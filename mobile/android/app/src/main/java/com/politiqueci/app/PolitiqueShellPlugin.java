package com.politiqueci.app;

import android.app.ActivityManager;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import androidx.core.app.NotificationManagerCompat;
import androidx.webkit.WebViewCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.appupdate.AppUpdateOptions;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.UpdateAvailability;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;
import java.util.ArrayList;
import java.util.List;

/**
 * What the page asks of the phone, beyond the standard Capacitor plugins. Same name and methods as
 * the iPhone app's plugin (mobile/ios/App/App/PolitiqueShellPlugin.swift), so the site calls one
 * thing; the methods Android adds are update, callState, backState and info.
 */
@CapacitorPlugin(name = "PolitiqueShell")
public class PolitiqueShellPlugin extends Plugin {

    private static final int UPDATE_REQUEST = 4127;

    private MainActivity main() {
        return getActivity() instanceof MainActivity ? (MainActivity) getActivity() : null;
    }

    // ---------------------------------------------------------------------------------------
    // Look
    // ---------------------------------------------------------------------------------------

    /** The page's theme (it can differ from the phone's when the member chose one in POLITIQUE). */
    @PluginMethod
    public void setTheme(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        MainActivity a = main();
        if (a != null) a.runOnUiThread(() -> a.paint(dark));
        call.resolve();
    }

    /**
     * Android launchers show a dot (or a count) for the notifications still in the shade; there is
     * no number to set. The page clears the read ones itself (lib/native.ts, setNativeBadge).
     */
    @PluginMethod
    public void setBadge(PluginCall call) {
        call.resolve();
    }

    // ---------------------------------------------------------------------------------------
    // Touch
    // ---------------------------------------------------------------------------------------

    @PluginMethod
    public void primeHaptics(PluginCall call) {
        call.resolve();
    }

    /**
     * A tap felt in the hand, with Android's own effects: they are tuned by each phone maker for
     * its motor and they follow the member's "touch feedback" setting, which a raw vibration ignores.
     */
    @PluginMethod
    public void haptic(PluginCall call) {
        String style = call.getString("style", "light");
        View view = getBridge().getWebView();
        int effect;
        switch (style == null ? "light" : style) {
            case "selection":
                effect = Build.VERSION.SDK_INT >= 34 ? HapticFeedbackConstants.SEGMENT_FREQUENT_TICK : HapticFeedbackConstants.CLOCK_TICK;
                break;
            case "medium":
                effect = HapticFeedbackConstants.CONTEXT_CLICK;
                break;
            case "rigid":
                effect = HapticFeedbackConstants.VIRTUAL_KEY;
                break;
            case "heavy":
                effect = HapticFeedbackConstants.LONG_PRESS;
                break;
            case "success":
                effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : -1;
                break;
            case "warning":
            case "error":
                effect = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : -1;
                break;
            default:
                effect = HapticFeedbackConstants.KEYBOARD_TAP;
        }
        if (effect >= 0) {
            view.post(() -> view.performHapticFeedback(effect));
        } else {
            // Before Android 11 there is no "done" or "refused" effect: two or three short pulses.
            pulses("success".equals(style) ? new long[] { 0, 14, 70, 14 } : new long[] { 0, 22, 60, 22, 60, 22 });
        }
        call.resolve();
    }

    private void pulses(long[] pattern) {
        try {
            if (Settings.System.getInt(getContext().getContentResolver(), Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) == 0) return;
            Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pattern, -1));
            else v.vibrate(pattern, -1);
        } catch (Exception ignored) {
            // A phone without a motor.
        }
    }

    // ---------------------------------------------------------------------------------------
    // Google Play: rating, update
    // ---------------------------------------------------------------------------------------

    /** Google Play's own rating card, inside the app. Play decides whether it really shows (it limits how often). */
    @PluginMethod
    public void requestReview(PluginCall call) {
        try {
            ReviewManager manager = ReviewManagerFactory.create(getContext());
            manager
                .requestReviewFlow()
                .addOnCompleteListener(task -> {
                    if (!task.isSuccessful() || getActivity() == null) {
                        call.resolve(new JSObject().put("asked", false));
                        return;
                    }
                    manager.launchReviewFlow(getActivity(), task.getResult()).addOnCompleteListener(done -> call.resolve(new JSObject().put("asked", true)));
                });
        } catch (Exception e) {
            call.resolve(new JSObject().put("asked", false));
        }
    }

    /**
     * Google Play's own update screen over the app: download and install without leaving POLITIQUE.
     * Answers started=false when Play has no newer version for this phone (or the app did not come
     * from Play); the page then opens the store page instead (app/components/shell/app-update.tsx).
     */
    @PluginMethod
    public void update(PluginCall call) {
        try {
            AppUpdateManager manager = AppUpdateManagerFactory.create(getContext());
            manager
                .getAppUpdateInfo()
                .addOnSuccessListener(info -> {
                    boolean waiting = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE;
                    boolean halfDone = info.updateAvailability() == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS;
                    if ((!waiting && !halfDone) || !info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE) || getActivity() == null) {
                        call.resolve(new JSObject().put("started", false));
                        return;
                    }
                    try {
                        manager.startUpdateFlowForResult(info, getActivity(), AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build(), UPDATE_REQUEST);
                        call.resolve(new JSObject().put("started", true));
                    } catch (Exception e) {
                        call.resolve(new JSObject().put("started", false));
                    }
                })
                .addOnFailureListener(e -> call.resolve(new JSObject().put("started", false)));
        } catch (Exception e) {
            call.resolve(new JSObject().put("started", false));
        }
    }

    // ---------------------------------------------------------------------------------------
    // Settings
    // ---------------------------------------------------------------------------------------

    /** POLITIQUE's page in the phone's settings. page: "notifications", "fullscreen" (ringing calls over the lock screen) or nothing. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        String page = call.getString("page", "");
        Context ctx = getContext();
        Intent i;
        if ("notifications".equals(page) && Build.VERSION.SDK_INT >= 26) {
            i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
        } else if ("fullscreen".equals(page) && Build.VERSION.SDK_INT >= 34) {
            i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", ctx.getPackageName(), null));
        } else if ("autostart".equals(page) && Makers.autoStart(ctx) != null) {
            // The maker's own screen (Tecno, Infinix, itel, Xiaomi, Oppo, Vivo, Huawei): Makers.java.
            i = Makers.autoStart(ctx);
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.getPackageName(), null));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(i);
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception e) {
            try {
                ctx.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.getPackageName(), null)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                call.resolve(new JSObject().put("opened", true));
            } catch (Exception e2) {
                call.resolve(new JSObject().put("opened", false));
            }
        }
    }

    /** What the phone allows right now, so the page can explain a call that does not ring instead of guessing. */
    @PluginMethod
    public void info(PluginCall call) {
        Context ctx = getContext();
        JSObject out = new JSObject();
        out.put("sdk", Build.VERSION.SDK_INT);
        out.put("notifications", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        boolean fullScreen = true;
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            fullScreen = nm != null && nm.canUseFullScreenIntent();
        }
        out.put("fullScreen", fullScreen);
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        out.put("batteryUnrestricted", pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName()));
        out.put("maker", Build.MANUFACTURER);
        out.put("model", Build.MODEL);
        // The maker has an "auto-start" screen: Android cannot say whether the switch on it is on.
        out.put("autostart", Makers.autoStart(ctx) != null);
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        out.put("lowRam", am != null && am.isLowRamDevice());
        // From the process being created to the first page starting to load, in milliseconds.
        out.put("startMs", Start.startMs());
        try {
            PackageInfo engine = WebViewCompat.getCurrentWebViewPackage(ctx);
            out.put("webview", engine == null ? "" : engine.versionName);
        } catch (RuntimeException e) {
            out.put("webview", "");
        }
        call.resolve(out);
    }

    /**
     * What the site wants for the next cold starts (Start.java): `start` is "full", "lite" or
     * "off"; `warm` the origins to connect to ahead, `quic` those that speak HTTP/3.
     */
    @PluginMethod
    public void tune(PluginCall call) {
        Start.tune(getContext(), call.getString("start", ""), strings(call.getArray("warm", null)), strings(call.getArray("quic", null)));
        call.resolve();
    }

    private static List<String> strings(JSArray array) {
        if (array == null) return null;
        List<String> out = new ArrayList<>();
        for (int i = 0; i < array.length() && i < 8; i++) {
            String s = array.optString(i, "");
            if (!s.isEmpty()) out.add(s);
        }
        return out;
    }

    // ---------------------------------------------------------------------------------------
    // The member's token for widgets, the share sheet and notification replies
    // ---------------------------------------------------------------------------------------

    /** After every launch the page hands over the device token (empty = signed out) and the member's language. */
    @PluginMethod
    public void setDeviceToken(PluginCall call) {
        Context ctx = getContext().getApplicationContext();
        String token = call.getString("token", "");
        String lang = call.getString("lang", "");
        String langBefore = Shared.lang(ctx);
        boolean changed = Shared.saveToken(ctx, token);
        if (lang != null && !lang.isEmpty()) Shared.saveLang(ctx, lang);
        boolean langChanged = !langBefore.equals(Shared.lang(ctx));
        if (changed && (token == null || token.isEmpty())) {
            // Signed out: nothing of the account stays on the home screen or in the shade.
            WidgetData.clear(ctx);
            Notifier.clearAll(ctx);
            ReplyQueue.clear(ctx);
            ShareQueue.clear(ctx);
        }
        if (changed || langChanged) {
            Shortcuts.refresh(ctx);
            Widgets.redraw(ctx);
        }
        WidgetJob.refreshNow(ctx);
        // Signed in (or another account): the phone's share sheet gets this account's conversations.
        if (changed && token != null && !token.isEmpty()) Conversations.forget(ctx);
        Conversations.syncIfStale(ctx);
        ReplyQueue.resume(ctx);
        ShareQueue.resume(ctx);
        call.resolve(new JSObject().put("changed", changed));
    }

    // ---------------------------------------------------------------------------------------
    // Back
    // ---------------------------------------------------------------------------------------

    /** root=true: the first screen with nothing open. Back is then Android's (home screen preview). */
    @PluginMethod
    public void backState(PluginCall call) {
        boolean root = Boolean.TRUE.equals(call.getBoolean("root", false));
        MainActivity a = main();
        if (a != null) a.runOnUiThread(() -> a.backState(root));
        call.resolve();
    }

    // ---------------------------------------------------------------------------------------
    // Calls
    // ---------------------------------------------------------------------------------------

    /**
     * The call the page is in. While one is active the app keeps the microphone when the member
     * switches to another app (an ongoing-call notification with "Hang up", as Android requires),
     * a video call shrinks to a floating window, and the screen turns off against the ear.
     */
    @PluginMethod
    public void callState(PluginCall call) {
        boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        boolean video = Boolean.TRUE.equals(call.getBoolean("video", false));
        String name = call.getString("name", "");
        String path = call.getString("url", "/messages");
        boolean ringing = Boolean.TRUE.equals(call.getBoolean("ringing", false));
        boolean small = Boolean.TRUE.equals(call.getBoolean("small", false));
        String id = call.getString("call");
        MainActivity a = main();
        if (a != null && a.bubble()) {
            // A bubble shows one conversation; calls belong to the app itself.
            call.resolve(new JSObject().put("background", false));
            return;
        }
        // In the order the page asked (its hang-up goes through the main thread too).
        bridge.executeOnMainThread(() -> {
            // This page rings or is in the call: the phone's own ringing hands over to it.
            if (id != null && (active || ringing)) CallNotifier.cancel(getContext(), id);
            call.resolve(new JSObject().put("background", callState(getContext(), a, active, ringing, small, video, name, path)));
        });
    }

    /**
     * What the page says about its call, on the main thread. True when the call keeps its microphone
     * behind other apps.
     *
     * A page that has just loaded says "no call" before it has asked the app whether one is on. When
     * the app's own engine runs a call or a live, that call is not the page's to end: its
     * notification, its microphone and its sound stay (from behind another app Android would not
     * give the microphone back). The engine puts everything away itself when its call ends
     * (MainActivity.callOver).
     */
    static boolean callState(Context ctx, MainActivity a, boolean active, boolean ringing, boolean small, boolean video, String name, String path) {
        if (!active && MainActivity.nativeOwnsCall()) return true;
        if (a != null) a.pageCall(active, ringing, small);
        if (a != null) a.callState(active, video);
        if (active) return CallService.start(ctx, name, video, path);
        CallService.stop(ctx);
        releaseAudio(ctx);
        return true;
    }

    private AudioManager audio() {
        return (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    /**
     * Where the call's sound goes. action: "state", "speaker" (with on), "picker" (next output:
     * headset or Bluetooth, loudspeaker, earpiece). Android has no microphone modes: the answer
     * carries no micMode and the page hides that row.
     */
    @PluginMethod
    public void callAudio(PluginCall call) {
        String action = call.getString("action", "state");
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        AudioManager am = audio();
        if (am == null) {
            call.reject("unavailable");
            return;
        }
        try {
            if ("speaker".equals(action)) {
                route(am, on ? Route.SPEAKER : (external(am) != null ? Route.EXTERNAL : Route.EARPIECE));
            } else if ("picker".equals(action)) {
                Route now = current(am);
                boolean hasExternal = external(am) != null;
                Route next;
                if (now == Route.EXTERNAL) next = Route.SPEAKER;
                else if (now == Route.SPEAKER) next = hasEarpiece(am) ? Route.EARPIECE : (hasExternal ? Route.EXTERNAL : Route.SPEAKER);
                else next = hasExternal ? Route.EXTERNAL : Route.SPEAKER;
                route(am, next);
            }
        } catch (Exception ignored) {
            // The phone refused the route: the answer below says where the sound really is.
        }
        CallService.routeChanged(getContext());
        Route r = current(am);
        JSObject out = new JSObject();
        out.put("speaker", r == Route.SPEAKER);
        out.put("external", r == Route.EXTERNAL);
        // Connected, even when the sound is not on it yet (Bluetooth has to be asked for).
        out.put("headset", hasExternal(am));
        AudioDeviceInfo ext = external(am);
        out.put("output", r == Route.EXTERNAL && ext != null && ext.getProductName() != null ? ext.getProductName().toString() : r == Route.SPEAKER ? "speaker" : "receiver");
        call.resolve(out);
    }

    private enum Route {
        EARPIECE,
        SPEAKER,
        EXTERNAL,
    }

    private static boolean isExternal(int type) {
        return (
            type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
            type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
            type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
            type == AudioDeviceInfo.TYPE_USB_HEADSET ||
            (Build.VERSION.SDK_INT >= 31 && type == AudioDeviceInfo.TYPE_BLE_HEADSET) ||
            (Build.VERSION.SDK_INT >= 28 && type == AudioDeviceInfo.TYPE_HEARING_AID)
        );
    }

    /** A headset, earbuds or a car connected right now, or null. */
    private static AudioDeviceInfo external(AudioManager am) {
        if (Build.VERSION.SDK_INT >= 31) {
            for (AudioDeviceInfo d : am.getAvailableCommunicationDevices()) if (isExternal(d.getType())) return d;
            return null;
        }
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (isExternal(d.getType())) return d;
        return null;
    }

    private static boolean hasEarpiece(AudioManager am) {
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) return true;
        return false;
    }

    /**
     * Loudspeaker on, or off to wherever a call's sound belongs (a headset, earbuds or a car when one
     * is connected, else the earpiece). The one way every call and live in the app moves its sound:
     * the page's (callAudio) and the app's own engine (NativeCallEngine, NativeLive via CallAudio).
     */
    static void speaker(AudioManager am, boolean on) {
        if (am == null) return;
        try {
            route(am, on ? Route.SPEAKER : (external(am) != null ? Route.EXTERNAL : Route.EARPIECE));
        } catch (Exception ignored) {
            // The phone refused the route; the sound stays where it is.
        }
    }

    /** A headset, earbuds or a car is connected right now. */
    static boolean hasExternal(AudioManager am) {
        try {
            return external(am) != null;
        } catch (Exception e) {
            return false;
        }
    }

    static boolean onEarpiece(AudioManager am) {
        return current(am) == Route.EARPIECE && hasEarpiece(am);
    }

    @SuppressWarnings("deprecation")
    private static Route current(AudioManager am) {
        if (Build.VERSION.SDK_INT >= 31) {
            AudioDeviceInfo d = am.getCommunicationDevice();
            if (d == null) return external(am) != null ? Route.EXTERNAL : Route.EARPIECE;
            if (d.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) return Route.SPEAKER;
            return isExternal(d.getType()) ? Route.EXTERNAL : Route.EARPIECE;
        }
        if (am.isSpeakerphoneOn()) return Route.SPEAKER;
        return am.isBluetoothScoOn() || am.isWiredHeadsetOn() ? Route.EXTERNAL : Route.EARPIECE;
    }

    @SuppressWarnings("deprecation")
    private static void route(AudioManager am, Route to) {
        if (Build.VERSION.SDK_INT >= 31) {
            List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
            AudioDeviceInfo pick = null;
            for (AudioDeviceInfo d : devices) {
                int t = d.getType();
                if (to == Route.SPEAKER && t == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) pick = d;
                else if (to == Route.EARPIECE && t == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) pick = d;
                else if (to == Route.EXTERNAL && isExternal(t) && pick == null) pick = d;
            }
            if (pick != null) am.setCommunicationDevice(pick);
            else am.clearCommunicationDevice();
            return;
        }
        if (to == Route.EXTERNAL && am.isBluetoothScoAvailableOffCall() && !am.isWiredHeadsetOn()) {
            am.setSpeakerphoneOn(false);
            am.startBluetoothSco();
            am.setBluetoothScoOn(true);
            return;
        }
        if (am.isBluetoothScoOn()) {
            am.setBluetoothScoOn(false);
            am.stopBluetoothSco();
        }
        am.setSpeakerphoneOn(to == Route.SPEAKER);
    }

    /** The page that held a call is gone: the phone's sound goes back to where it was. */
    static void releaseAudio(Context ctx) {
        release((AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE));
    }

    /** The call is over: the phone's sound goes back to where it was. */
    @SuppressWarnings("deprecation")
    static void release(AudioManager am) {
        if (am == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 31) am.clearCommunicationDevice();
            else {
                if (am.isBluetoothScoOn()) {
                    am.setBluetoothScoOn(false);
                    am.stopBluetoothSco();
                }
                am.setSpeakerphoneOn(false);
            }
        } catch (Exception ignored) {
            // Nothing to give back.
        }
    }
}
