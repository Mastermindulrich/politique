package com.politiqueci.app;

import android.app.KeyguardManager;
import android.app.PictureInPictureParams;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.Rational;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.BackEventCompat;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;
import com.getcapacitor.PluginHandle;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.json.JSONObject;

/**
 * The one screen of the app: the site in a web view (Capacitor), with what Android expects around
 * it. The iPhone twins are MainViewController.swift and SceneDelegate.swift.
 *
 * - Links, widgets, shortcuts, tiles and notifications all arrive as "open this politique-ci.com
 *   page". A closed app starts directly on that page (no detour by the home feed); a running app
 *   hands the page to the site's own router (lib/native.ts, listenAppLinks).
 * - Back follows the finger on Android 14 and later (predictive back): the page draws the screen
 *   underneath (app/components/shell/edge-back.tsx) and on the first screen the system shows the
 *   home screen behind the app.
 * - A page that cannot load shows the bundled "no connection" screen and comes back by itself
 *   (LoadGuard).
 * - Calls: over the lock screen while ringing, picture-in-picture for video calls.
 *
 * BubbleActivity is this same screen inside a conversation's bubble; what differs is marked with
 * bubble() below.
 */
public class MainActivity extends BridgeActivity {

    /** The page colours of the site (app/globals.css), so no other colour ever flashes around it. */
    static final int PAGE_LIGHT = 0xFFFFFFFF;
    static final int PAGE_DARK = 0xFF0E0F11;

    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    /** How many full screens of the app are showing (0 or 1; a bubble does not count). */
    private static int showing;

    /** False while Capacitor builds the bridge: it replays the launch intent, which onCreate handles itself. */
    private boolean ready;
    private OnBackPressedCallback back;
    private boolean videoCall;
    /** Which call shows over the lock screen, and what the page has said of it. */
    private final LockCall lock = new LockCall();
    private final Runnable lockWait = this::lockWaited;
    private View lockCover;

    static MainActivity current() {
        return current.get();
    }

    /**
     * True while the app itself is on screen: the page then shows its own banner for a new message
     * and rings by itself. A bubble or the share sheet on screen is not the app: notifications are
     * still drawn by the phone then.
     */
    static boolean onScreen() {
        return showing > 0;
    }

    /** True in BubbleActivity: one conversation floating over other apps. */
    boolean bubble() {
        return false;
    }

    // ---------------------------------------------------------------------------------------
    // Launch
    // ---------------------------------------------------------------------------------------

    private Reconnect reconnect;
    private long lastNetworkBack;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PolitiqueAuthPlugin.class);
        registerPlugin(PolitiqueShellPlugin.class);
        registerPlugin(PolitiqueRTCPlugin.class);
        registerPlugin(PolitiqueVaultPlugin.class);
        registerPlugin(PolitiqueMediaPlugin.class);

        Intent launch = getIntent();
        // Android restoring the app after it was put away: the page it had comes back, not the old link.
        String start = savedInstanceState == null || bubble() ? startPath(launch) : null;
        // The end of a sign-in on an old web view needs LoadGuard, which takes over only once Capacitor
        // has begun to load its first page: that first page is then the feed, replaced below.
        String afterGuard = null;
        if (start != null && start.startsWith("/auth/") && LoadGuard.followsRedirectsItself()) {
            afterGuard = start;
            start = null;
        }
        // A bubble tells the site what it is (lib/native.ts, inBubble), on every start.
        if (bubble()) config = configStartingAt(start == null ? "/messages" : start, " " + BubbleActivity.USER_AGENT);
        else if (start != null) config = configStartingAt(start, "");

        // The page draws behind the status and navigation bars on every Android version (it keeps
        // clear of them itself, with the same safe-area rules as on iPhone). Android 15 and later
        // do this by themselves; this makes earlier versions look the same.
        EdgeToEdge.enable(this);
        // While Capacitor builds its bridge, the page it will load is already on its way (Start.java).
        // The end of a sign-in carries a code that works once: never fetched ahead.
        boolean once = afterGuard != null || (start != null && start.startsWith("/auth/"));
        if (!bubble()) Start.ahead(this, savedInstanceState == null && !once ? Shared.SITE + (start == null ? "/accueil" : start) : null);
        super.onCreate(savedInstanceState);
        // Only the R8 test build (res values web_inspect, never in a store build): Capacitor turned
        // remote debugging off in super.onCreate since that build is not debuggable; the emulator
        // test needs it to read the page.
        if (getResources().getBoolean(R.bool.web_inspect)) WebView.setWebContentsDebuggingEnabled(true);
        if (!bubble()) current = new WeakReference<>(this);
        if (bridge == null) return; // No web view on this phone: Capacitor shows its own message.
        ready = true;
        // The screen built again (page process lost, app restored): Android remembers that it showed
        // over the lock screen, this object does not. Only a call that is still on keeps that.
        if (savedInstanceState != null && !bubble()) {
            if (nativeOwnsCall()) lock.begin("restored", true);
            else showOverLock(false);
        }

        WebView web = bridge.getWebView();
        LoadGuard guard = new LoadGuard(bridge, this::pageStarted, this::rendererGone);
        bridge.setWebViewClient(guard);
        guard.guardServiceWorker();
        if (afterGuard != null) web.loadUrl(Shared.SITE + afterGuard);
        // The page has its own pull-to-refresh; the stretch of a native list would fight it.
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.getSettings().setTextZoom(textZoom(getResources().getConfiguration()));
        darkForOldWebView(web, night(getResources().getConfiguration()));
        Start.tuned(this, web.getSettings());
        // "Add a photo" opens Android's photo picker; everything else stays Capacitor's (MediaChrome.java).
        try {
            web.setWebChromeClient(new MediaChrome(bridge));
        } catch (RuntimeException e) {
            // Capacitor's own chooser stays in place.
        }
        paint(night(getResources().getConfiguration()));
        listenBack();
        // onStart, right after, starts listening.
        reconnect = new Reconnect(this, this::networkBack);

        if (bubble()) return;
        if (savedInstanceState == null) afterLaunch(launch);
        Shortcuts.refresh(this);
        WidgetJob.schedule(this);
    }

    @Override
    public void onStart() {
        super.onStart();
        if (!bubble()) showing++;
        // Only while the app is on screen: a connection coming back then brings the site back.
        if (reconnect != null) reconnect.start();
    }

    @Override
    public void onStop() {
        if (!bubble()) showing = Math.max(0, showing - 1);
        if (reconnect != null) reconnect.stop();
        super.onStop();
    }

    /**
     * The phone's connection works again (Reconnect.java): if the "no connection" page is on screen,
     * go back to the page it stands for. Never more than once every few seconds.
     */
    private void networkBack() {
        if (bridge == null || bridge.getWebView() == null || isFinishing()) return;
        String offline = bridge.getErrorUrl();
        String url = bridge.getWebView().getUrl();
        if (offline == null || url == null || !url.startsWith(offline)) return;
        long now = SystemClock.elapsedRealtime();
        if (now - lastNetworkBack < 5000) return;
        lastNetworkBack = now;
        bridge.getWebView().loadUrl(Shared.SITE + offlineTarget(Uri.parse(url)));
    }

    /** Where the offline page was going (its ?to=), only a path on the site; the feed otherwise. Same rule as offline.html. */
    static String offlineTarget(Uri offlinePage) {
        String to = null;
        try {
            to = offlinePage.getQueryParameter("to");
        } catch (RuntimeException ignored) {}
        if (to == null || to.length() < 1 || to.charAt(0) != '/' || (to.length() > 1 && (to.charAt(1) == '/' || to.charAt(1) == '\\'))) return "/accueil";
        return to;
    }

    @Override
    public void onResume() {
        super.onResume();
        // A native call or live whose camera another app took gets it back now (CameraWatch).
        CameraWatch.resumeAll();
        if (!locked()) uncover();
        // The people Android offers in its share sheet: this account's latest conversations.
        if (!bubble()) Conversations.syncIfStale(this);
    }

    /** The page a closed app should start on for this intent, or null for the home feed. */
    private String startPath(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (CallNotifier.ACTION_ANSWER.equals(action) || CallNotifier.ACTION_SHOW.equals(action)) {
            String callId = intent.getStringExtra("call_id");
            if (callId == null) return null;
            return CallNotifier.path(intent.getStringExtra("url"), callId, CallNotifier.ACTION_ANSWER.equals(action));
        }
        if (Intent.ACTION_VIEW.equals(action)) {
            Uri data = intent.getData();
            // Back from Google or Apple, to an app Android had ended meanwhile.
            if (AuthReturn.is(data)) return AuthReturn.path(this, data);
            return Shared.siteLink(data) && !browserOnly(data) ? Shared.pathOf(data) : null;
        }
        // A notification shown by the phone itself (old builds' format, or the app was force-stopped).
        Bundle extras = intent.getExtras();
        if (extras != null && extras.containsKey("google.message_id")) {
            String url = extras.getString("url");
            if (url != null && url.startsWith("/") && !url.startsWith("//")) return url;
        }
        return null;
    }

    /**
     * Capacitor's settings with the first page replaced. The App plugin then reports the same link
     * as "launch URL", and the page sees it is already there (lib/native.ts). agentSuffix is added
     * to what the web view calls itself ("" for none).
     */
    private CapConfig configStartingAt(String path, String agentSuffix) {
        try (InputStream in = getAssets().open("capacitor.config.json")) {
            JSONObject json = new JSONObject(new String(Shared.readAll(in, 1024 * 1024), StandardCharsets.UTF_8));
            JSONObject server = json.optJSONObject("server");
            if (server == null) return null;
            Uri home = Uri.parse(server.optString("url", Shared.SITE));
            if (home.getScheme() == null || home.getAuthority() == null) return null;
            server.put("url", home.getScheme() + "://" + home.getAuthority() + path);
            if (!agentSuffix.isEmpty()) {
                JSONObject phone = json.optJSONObject("android");
                String agent = phone == null ? "" : phone.optString("appendUserAgent", "");
                if (agent.isEmpty()) agent = json.optString("appendUserAgent", Shared.USER_AGENT);
                if (phone == null) json.put("android", phone = new JSONObject());
                phone.put("appendUserAgent", agent + agentSuffix);
            }
            // This way of loading the settings does not see that the build is a test build.
            if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
                JSONObject android = json.optJSONObject("android");
                if (android == null) json.put("android", android = new JSONObject());
                android.put("webContentsDebuggingEnabled", true);
                android.put("loggingBehavior", "production");
            }
            @SuppressWarnings("deprecation")
            CapConfig c = new CapConfig(getAssets(), json);
            return c;
        } catch (Exception e) {
            return null;
        }
    }

    /** What the launch intent still needs once the page is loading. */
    private void afterLaunch(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (CallNotifier.ACTION_ANSWER.equals(action) || CallNotifier.ACTION_SHOW.equals(action)) {
            String callId = intent.getStringExtra("call_id");
            if (callId != null) overLockScreen(callId, CallNotifier.ACTION_ANSWER.equals(action), intent.getStringExtra("caller"));
        } else if (Intent.ACTION_VIEW.equals(action) && Shared.siteLink(intent.getData()) && browserOnly(intent.getData())) {
            openInBrowser(intent.getData());
        }
    }

    // ---------------------------------------------------------------------------------------
    // While running
    // ---------------------------------------------------------------------------------------

    @Override
    protected void onNewIntent(Intent intent) {
        if (!ready || intent == null) {
            super.onNewIntent(intent);
            return;
        }
        String action = intent.getAction();
        if (CallNotifier.ACTION_ANSWER.equals(action) || CallNotifier.ACTION_SHOW.equals(action)) {
            super.onNewIntent(new Intent(Intent.ACTION_MAIN));
            String callId = intent.getStringExtra("call_id");
            if (callId == null) return;
            boolean answer = CallNotifier.ACTION_ANSWER.equals(action);
            overLockScreen(callId, answer, intent.getStringExtra("caller"));
            String target = CallNotifier.target(bridge.getServerUrl(), intent.getStringExtra("url"), callId, answer);
            bridge.getWebView().post(() -> bridge.getWebView().loadUrl(target));
            return;
        }
        if (Intent.ACTION_VIEW.equals(action) && Shared.siteLink(intent.getData())) {
            if (browserOnly(intent.getData())) {
                super.onNewIntent(new Intent(Intent.ACTION_MAIN));
                openInBrowser(intent.getData());
                return;
            }
            // The page showing is the bundled "no connection" screen: it has no router to hand the link to.
            String now = bridge.getWebView().getUrl();
            if (now == null || !Shared.siteLink(Uri.parse(now))) {
                super.onNewIntent(new Intent(Intent.ACTION_MAIN));
                String target = origin() + Shared.pathOf(intent.getData());
                bridge.getWebView().post(() -> bridge.getWebView().loadUrl(target));
                return;
            }
        }
        if (AuthReturn.is(intent.getData()) && !signInWaiting()) {
            // The screen was built again while the browser was in front: its page no longer waits.
            String path = AuthReturn.path(this, intent.getData());
            super.onNewIntent(new Intent(Intent.ACTION_MAIN));
            if (path != null) bridge.getWebView().post(() -> bridge.getWebView().loadUrl(origin() + path));
            return;
        }
        // Site links reach the page through the App plugin ("appUrlOpen"), sign-in answers through
        // PolitiqueAuthPlugin, tapped notifications through the push plugin.
        super.onNewIntent(intent);
    }

    private boolean signInWaiting() {
        PluginHandle auth = bridge.getPlugin("PolitiqueAuth");
        return auth != null && auth.getInstance() instanceof PolitiqueAuthPlugin && ((PolitiqueAuthPlugin) auth.getInstance()).waiting();
    }

    /** The site this build opens (https://www.politique-ci.com unless a test build points elsewhere). */
    private String origin() {
        Uri base = Uri.parse(bridge.getServerUrl());
        return base.getScheme() + "://" + base.getAuthority();
    }

    /** Addresses of the site that are not pages: they belong to the browser that asked for them. */
    private static boolean browserOnly(Uri uri) {
        String p = uri == null || uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.ROOT);
        return p.startsWith("/api/") || p.startsWith("/auth/start");
    }

    /** Hands a link back to the phone's browser, never to this app again. */
    private void openInBrowser(Uri uri) {
        Intent anyBrowser = new Intent(Intent.ACTION_VIEW, Uri.fromParts("https", "", null)).addCategory(Intent.CATEGORY_BROWSABLE);
        Intent i = new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        i.setSelector(anyBrowser);
        try {
            startActivity(i);
        } catch (ActivityNotFoundException | SecurityException e) {
            try {
                new CustomTabsIntent.Builder().build().launchUrl(this, uri);
            } catch (Exception ignored) {
                // No browser on this phone: nothing to open it with.
            }
        }
    }

    // ---------------------------------------------------------------------------------------
    // Colours, text size, a web view that stopped
    // ---------------------------------------------------------------------------------------

    private static boolean night(Configuration c) {
        return (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    /**
     * Paints everything around the page in the page's colour and picks dark or light icons for the
     * status and navigation bars. Called at launch with the phone's theme, then by the page with
     * its own (PolitiqueShell.setTheme), which may differ when the member chose one in the app.
     */
    private boolean dark;

    /** The page's own colour again (after a native call's video stopped showing through it). */
    void repaint() {
        paint(dark);
    }

    void paint(boolean dark) {
        this.dark = dark;
        int colour = dark ? PAGE_DARK : PAGE_LIGHT;
        Window w = getWindow();
        w.getDecorView().setBackgroundColor(colour);
        if (bridge != null && bridge.getWebView() != null) bridge.getWebView().setBackgroundColor(colour);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(w, w.getDecorView());
        bars.setAppearanceLightStatusBars(!dark);
        bars.setAppearanceLightNavigationBars(!dark);
        // No grey veil behind the three-button navigation bar: the page's own bar sits there.
        if (Build.VERSION.SDK_INT >= 29) {
            w.setNavigationBarContrastEnforced(false);
            w.setStatusBarContrastEnforced(false);
        }
    }

    /**
     * The phone's "font size" setting, within the range the layout was designed for. Without a
     * ceiling the largest sizes (200 % on Android 14) break the tab bar and the composer; the page
     * still grows up to 130 %, like Dynamic Type on the iPhone app.
     */
    private static int textZoom(Configuration c) {
        float scale = Math.max(0.85f, Math.min(1.3f, c.fontScale));
        return Math.round(scale * 100);
    }

    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().getSettings().setTextZoom(textZoom(newConfig));
            darkForOldWebView(bridge.getWebView(), night(newConfig));
        }
    }

    /**
     * Tells the page the phone is in dark mode on web views older than about Chrome 105 (the ones
     * phones that never update keep, like Android 11's Chrome 83). Those only report
     * prefers-color-scheme: dark under their "force dark" setting, which an app theme alone does
     * not turn on: the site stayed white at night there (seen on the emulator, December 2026).
     * "Web theme only" means the site's own dark look, never Chrome's automatic darkening. Newer
     * web views (ALGORITHMIC_DARKENING) follow the app's DayNight theme by themselves: left alone.
     */
    @SuppressWarnings("deprecation")
    private static void darkForOldWebView(WebView web, boolean dark) {
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) return;
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK)
                    || !WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK_STRATEGY)) return;
            WebSettingsCompat.setForceDarkStrategy(web.getSettings(), WebSettingsCompat.DARK_STRATEGY_WEB_THEME_DARKENING_ONLY);
            WebSettingsCompat.setForceDark(web.getSettings(), dark ? WebSettingsCompat.FORCE_DARK_ON : WebSettingsCompat.FORCE_DARK_OFF);
        } catch (RuntimeException e) {
            // A web view that refuses: the page stays in its light look, as before.
        }
    }

    /** Android stopped the web view's process (low memory, or it crashed): start the screen again instead of a dead white page. */
    private void rendererGone() {
        if (isFinishing() || isDestroyed()) return;
        recreate();
    }

    // ---------------------------------------------------------------------------------------
    // Back
    // ---------------------------------------------------------------------------------------

    /**
     * Back belongs to the page: it closes the sheet on top, or goes one screen back, with the
     * picture following the finger where Android reports the gesture's progress (14 and later).
     * The page answers `true` when it took care of it; otherwise the web view's own history is
     * used, and on the very first screen the app steps aside like any Android app.
     */
    private void listenBack() {
        back =
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackStarted(@NonNull BackEventCompat e) {
                    page("start(" + (e.getSwipeEdge() == BackEventCompat.EDGE_RIGHT ? 1 : 0) + "," + css(e.getTouchY()) + ")");
                }

                @Override
                public void handleOnBackProgressed(@NonNull BackEventCompat e) {
                    page("progress(" + String.format(Locale.US, "%.4f", e.getProgress()) + "," + css(e.getTouchY()) + ")");
                }

                @Override
                public void handleOnBackCancelled() {
                    page("cancel()");
                }

                @Override
                public void handleOnBackPressed() {
                    WebView web = bridge.getWebView();
                    String url = web.getUrl();
                    if (url == null || !Shared.siteLink(Uri.parse(url))) {
                        // The "no connection" screen: nothing behind it worth going back to.
                        leave();
                        return;
                    }
                    web.evaluateJavascript(
                        "(function(){try{var b=window.PolitiqueBack;return b&&b.commit?b.commit():null}catch(e){return null}})()",
                        answer -> {
                            if ("true".equals(answer)) return;
                            if (!"\"exit\"".equals(answer) && web.canGoBack()) web.goBack();
                            else leave();
                        }
                    );
                }
            };
        getOnBackPressedDispatcher().addCallback(this, back);
    }

    /** Nothing left to go back to: the app steps aside. (A bubble folds back into its circle instead.) */
    void leave() {
        moveTaskToBack(true);
    }

    /** Android's own answer to back, as if the app had not asked for it. */
    void systemBack() {
        if (back == null) return;
        back.setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        back.setEnabled(true);
    }

    /** A length from Android (pixels) in the page's unit. */
    private String css(float px) {
        return String.format(Locale.US, "%.1f", px / getResources().getDisplayMetrics().density);
    }

    private void page(String call) {
        if (bridge == null || bridge.getWebView() == null) return;
        bridge.getWebView().evaluateJavascript("try{window.PolitiqueBack&&window.PolitiqueBack." + call + "}catch(e){}", null);
    }

    /**
     * The page says it is on the app's first screen with nothing open: back is then left to
     * Android, which shows the home screen behind the app while the finger moves.
     */
    void backState(boolean root) {
        if (back != null) back.setEnabled(!root);
    }

    /** A new page is loading: until it reports its own state, back is the app's again. */
    void pageStarted() {
        Start.pageStarted();
        if (back != null) back.setEnabled(true);
        // A new page load means the page that held a call is gone, and its call with it (the call
        // lives in the page: WebRTC ends with its document). Phone apps tie the call's notification,
        // microphone service and sound route to the call itself, so a call that no longer exists
        // never leaves "Ongoing call" with a running timer, a screen kept on, the screen turning off
        // against the ear or the loudspeaker forced on. The new page starts it again if it calls.
        // (iPhone counterpart: endStrayNativeCalls in lib/native-call.ts, 2026-12-18.)
        // A call or live run by the app's own engine is not the page's: it goes on, the way
        // WhatsApp's call outlives its screen, and the new page shows it again.
        if (!bubble() && CallService.isRunning() && !nativeOwnsCall()) callGone();
    }

    /** True while the app's own engine (not the page) runs a call or a live. */
    static boolean nativeOwnsCall() {
        NativeCallEngine engine = NativeCallEngine.peek();
        NativeLive live = NativeLive.peek();
        return (engine != null && engine.active()) || (live != null && live.isOpen());
    }

    /**
     * The app's own engine ended its call or live: the screen may sleep and lock again even when no
     * page is there to say so (it is loading again, or its renderer was taken for memory).
     */
    static void callOver() {
        MainActivity a = current();
        if (a != null) a.runOnUiThread(() -> {
            a.callState(false, false);
            a.lockState(false, false);
        });
    }

    /** The page's call ended without the page saying so (page reloaded, renderer died, app closed). */
    private void callGone() {
        callState(false, false);
        lockState(false, false);
        CallService.stop(this);
        PolitiqueShellPlugin.releaseAudio(this);
    }

    // ---------------------------------------------------------------------------------------
    // Calls
    // ---------------------------------------------------------------------------------------

    /**
     * Opened from the ringing notification: show over the lock screen. The page needs a few seconds
     * to load and to hear the caller's next ring, so until it says that it rings (or is in the call):
     * - the notification keeps ringing, unless the member already answered on it;
     * - on a locked phone a plain "incoming call" screen covers the page: whoever holds the phone
     *   must not read the conversation behind it.
     * A page that never says so gives the lock screen back after LockCall.WAIT_MS.
     */
    private void overLockScreen(String callId, boolean answer, String caller) {
        lock.begin(callId, false);
        showOverLock(true);
        View decor = getWindow().getDecorView();
        decor.removeCallbacks(lockWait);
        decor.postDelayed(lockWait, LockCall.WAIT_MS);
        if (locked()) cover(caller, answer);
        if (!answer) return;
        CallNotifier.markDone(callId);
        CallNotifier.cancel(this, callId);
        askUnlock();
    }

    private void showOverLock(boolean on) {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(on);
            setTurnScreenOn(on);
            return;
        }
        int flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
        if (on) getWindow().addFlags(flags);
        else getWindow().clearFlags(flags);
    }

    private boolean locked() {
        KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        return km != null && km.isKeyguardLocked();
    }

    private void askUnlock() {
        KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && km != null) km.requestDismissKeyguard(this, null);
    }

    /** What the page says of its call, first thing (PolitiqueShell.callState): it rings, it is on, it is a small window. */
    void pageCall(boolean active, boolean ringing, boolean small) {
        if (bubble()) return;
        lockState(active, ringing);
        // The call became a small window over the rest of the app: that needs the phone unlocked.
        if (active && small && lock.on() && locked()) {
            askUnlock();
            lockEnd();
        }
    }

    private void lockState(boolean active, boolean ringing) {
        switch (lock.page(active, ringing)) {
            case SHOW:
                uncover();
                break;
            case END:
                lockEnd();
                break;
            default:
                break;
        }
    }

    private void lockWaited() {
        if (lock.waited()) lockEnd();
    }

    /** The caller gave up, or another phone answered, before this page picked the call up. */
    static void callOverBeforePickedUp(String callId) {
        MainActivity a = current();
        if (a != null) a.runOnUiThread(() -> {
            if (a.lock.over(callId)) a.lockEnd();
        });
    }

    /** A locked phone shows nothing of POLITIQUE again. */
    private void lockEnd() {
        lock.end();
        getWindow().getDecorView().removeCallbacks(lockWait);
        showOverLock(false);
        // Still locked: the cover stays while the lock screen comes back (onResume takes it away).
        if (!locked()) uncover();
    }

    private void cover(String caller, boolean answer) {
        uncover();
        ViewGroup root = findViewById(android.R.id.content);
        if (root == null) return;
        LinearLayout v = new LinearLayout(this);
        v.setOrientation(LinearLayout.VERTICAL);
        v.setGravity(Gravity.CENTER);
        v.setBackgroundColor(ContextCompat.getColor(this, R.color.splash_bg));
        v.setClickable(true); // Nothing reaches the page behind.
        int pad = Math.round(24 * getResources().getDisplayMetrics().density);
        v.setPadding(pad, pad, pad, pad);
        v.addView(coverLine(caller == null || caller.trim().isEmpty() ? "POLITIQUE" : caller.trim(), 28));
        v.addView(coverLine(Shared.text(this, answer ? R.string.call_connecting : R.string.call_incoming), 17));
        root.addView(v, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        lockCover = v;
    }

    private TextView coverLine(String text, int sp) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextSize(sp);
        t.setTextColor(0xFFFFFFFF);
        t.setGravity(Gravity.CENTER);
        t.setMaxLines(2);
        t.setEllipsize(TextUtils.TruncateAt.END);
        return t;
    }

    private void uncover() {
        View v = lockCover;
        lockCover = null;
        if (v != null && v.getParent() instanceof ViewGroup) ((ViewGroup) v.getParent()).removeView(v);
    }

    boolean covered() {
        return lockCover != null;
    }

    /**
     * The page reports the call it is in (PolitiqueShell.callState): screen kept on, floating window.
     */
    void callState(boolean active, boolean video) {
        if (bubble()) return;
        videoCall = active && video;
        if (active) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 26 && canFloat()) {
            try {
                setPictureInPictureParams(floating(videoCall));
            } catch (Exception ignored) {
                // A phone that refuses these settings simply has no floating window.
            }
        }
    }

    private boolean canFloat() {
        return Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    @androidx.annotation.RequiresApi(26)
    private PictureInPictureParams floating(boolean auto) {
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(new Rational(9, 16));
        if (Build.VERSION.SDK_INT >= 31) {
            // Android 12 and later: the call shrinks into the corner by itself on the way home.
            b.setAutoEnterEnabled(auto);
            b.setSeamlessResizeEnabled(false);
        }
        return b.build();
    }

    /** Before Android 12: leaving a video call with Home shrinks it into a floating window. */
    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (videoCall && Build.VERSION.SDK_INT >= 26 && Build.VERSION.SDK_INT < 31 && canFloat()) {
            try {
                enterPictureInPictureMode(floating(false));
            } catch (Exception ignored) {
                // Not allowed right now (the member switched it off for POLITIQUE in the phone's settings).
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPictureInPicture, @NonNull Configuration newConfig) {
        super.onPictureInPictureModeChanged(inPictureInPicture, newConfig);
        // The page shows only the other person's video while it is a small floating window (globals.css, html.pip-window).
        if (bridge != null) bridge.triggerWindowJSEvent("politique:pip", "{\"active\":" + inPictureInPicture + "}");
    }

    /** "Hang up" on the call notification, while the app is in the background. */
    void hangUp() {
        if (bridge != null) bridge.triggerWindowJSEvent("politique:hangup", "{}");
    }

    @Override
    public void onDestroy() {
        getWindow().getDecorView().removeCallbacks(lockWait);
        if (current.get() == this) current = new WeakReference<>(null);
        // The page is gone, and the call with it (a bubble never holds a call). A call or live
        // run by the app's own engine is not the page's: it goes on, and the next page shows it.
        if (!bubble() && CallService.isRunning() && !nativeOwnsCall()) callGone();
        super.onDestroy();
    }
}
