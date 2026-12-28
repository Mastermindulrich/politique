package com.politiqueci.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * Keeps a call alive when the member leaves POLITIQUE for another app or locks the phone.
 *
 * Android cuts the microphone of an app that is no longer on screen unless it runs a visible
 * "foreground service": that is the ongoing-call notification with its timer and "Hang up", the
 * same one phone and chat apps show. The page starts it when a call begins and stops it when the
 * call ends (PolitiqueShell.callState, app/components/call/call-provider.tsx).
 *
 * It also turns the screen off against the ear during a voice call on the earpiece.
 */
public class CallService extends Service {

    static final String ACTION_HANGUP = "com.politiqueci.app.HANG_UP";
    private static final String CHANNEL = "ongoing_call";
    private static final int ID = 0x70C411;

    static CallService running;
    /** Between start and stop. Android starts a service a moment later: the call may already be over. */
    private static boolean wanted;

    private PowerManager.WakeLock nearEar;
    private boolean video;
    private String name;
    private String path;
    /** On air in a live (NativeLive) rather than in a call: "Live in progress" and "End live". */
    private boolean live;
    private long since;

    /** True when the call will keep its microphone in the background. */
    static boolean start(Context ctx, String name, boolean video, String path) {
        return start(ctx, name, video, path, false);
    }

    static boolean start(Context ctx, String name, boolean video, String path, boolean live) {
        CallService s = running;
        if (s != null) {
            s.live = live;
            s.show(name, video, path);
            return true;
        }
        // Android refuses a microphone service to an app that has no microphone permission yet.
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false;
        try {
            ctx.startService(new Intent(ctx, CallService.class).putExtra("name", name).putExtra("video", video).putExtra("url", path).putExtra("live", live));
            wanted = true;
            return true;
        } catch (Exception e) {
            // The app is not on screen right now: Android does not let a service start. The next report from the page tries again.
            return false;
        }
    }

    /** True while a page has reported a call (the ongoing-call notification is up). */
    static boolean isRunning() {
        return running != null;
    }

    static void stop(Context ctx) {
        if (running == null && !wanted) return;
        wanted = false;
        // Forgotten now, not when Android gets round to onDestroy: a call starting right after this one
        // must start the service again, not write on the notification that is being taken down.
        running = null;
        try {
            ctx.stopService(new Intent(ctx, CallService.class));
        } catch (Exception ignored) {
            // Already gone.
        }
    }

    /** The sound moved (loudspeaker, earpiece, headset): the screen-off-near-the-ear rule follows. */
    static void routeChanged(Context ctx) {
        CallService s = running;
        if (s != null) s.proximity();
    }

    /**
     * My camera went on or off in a call that already had a picture (the other person's): the page has
     * nothing new to report, but the service must now hold the camera too, or Android cuts it as
     * soon as the app is behind another one, and the screen must stay lit away from the ear.
     */
    static void cameraChanged() {
        CallService s = running;
        if (s == null || s.live) return;
        NativeCallEngine engine = NativeCallEngine.peek();
        s.show(s.name, s.video || (engine != null && engine.isVideo()), s.path);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || !wanted) {
            // Restarted by Android without the page, or the call ended before the service was up:
            // there is no call any more.
            stopSelf();
            return START_NOT_STICKY;
        }
        if (since == 0) since = System.currentTimeMillis();
        running = this;
        live = intent.getBooleanExtra("live", false);
        show(intent.getStringExtra("name"), intent.getBooleanExtra("video", false), intent.getStringExtra("url"));
        return START_NOT_STICKY;
    }

    private void show(String name, boolean video, String path) {
        this.video = video;
        this.name = name;
        this.path = path;
        Context text = Shared.localized(this);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, text.getString(R.string.ch_ongoing), NotificationManager.IMPORTANCE_LOW);
                ch.setDescription(text.getString(R.string.ch_ongoing_about));
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent open = PendingIntent.getActivity(this, 41, new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags);
        PendingIntent hangUp = PendingIntent.getBroadcast(this, 42, new Intent(this, CallActionReceiver.class).setAction(ACTION_HANGUP), flags);
        Person person = new Person.Builder().setName(name == null || name.trim().isEmpty() ? "POLITIQUE" : name.trim()).setImportant(true).build();
        Notification n = live
            ? new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_politique)
                .setColor(ContextCompat.getColor(this, R.color.notificationAccent))
                .setContentTitle(name == null || name.trim().isEmpty() ? "POLITIQUE" : name.trim())
                .setContentText(text.getString(R.string.live_ongoing))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(true)
                .setWhen(since)
                .setUsesChronometer(true)
                .setContentIntent(open)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .addAction(0, text.getString(R.string.live_end), hangUp)
                .build()
            : new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_politique)
            .setColor(ContextCompat.getColor(this, R.color.notificationAccent))
            .setContentText(text.getString(video ? R.string.call_ongoing_video : R.string.call_ongoing_voice))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(true)
            .setWhen(since)
            .setUsesChronometer(true)
            .setContentIntent(open)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(person, hangUp).setIsVideo(video))
            .build();
        int wanted = Build.VERSION.SDK_INT >= 30 ? types(video) : 0;
        try {
            ServiceCompat.startForeground(this, ID, n, wanted);
        } catch (Exception e) {
            // Android 14 and later refuse to add the camera to a service while the app is not on
            // screen (a voice call turned video from the floating window, a live resumed behind
            // another app). Keep the microphone rather than drop the whole call: the camera joins
            // at the next report from the page with the app back on screen.
            boolean retried = false;
            if (Build.VERSION.SDK_INT >= 30 && wanted != ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) {
                try {
                    ServiceCompat.startForeground(this, ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
                    retried = true;
                } catch (Exception ignored) {
                    // Microphone refused too: handled below.
                }
            }
            if (!retried) {
                // Refused (the microphone permission was taken back mid-call): the call goes on while the app is on screen.
                stopSelf();
                return;
            }
        }
        proximity();
    }

    /**
     * Microphone always; camera too for a video call run by the app's own engine, so the other
     * person keeps seeing us while POLITIQUE is in a floating window or behind another app.
     */
    private int types(boolean video) {
        int t = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        NativeCallEngine engine = NativeCallEngine.peek();
        NativeLive onAir = NativeLive.peek();
        boolean nativeVideo = (video && engine != null && engine.active() && engine.isVideo()) || (onAir != null && onAir.isOpen());
        if (nativeVideo && ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            t |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        }
        return t;
    }

    /**
     * Screen off against the ear: for a call heard in the earpiece in which I am not filming myself.
     * The other person turning their camera on does not count: the phone may still be against my ear,
     * and a screen lighting up there lets a cheek hang up.
     */
    private void proximity() {
        AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        NativeCallEngine engine = NativeCallEngine.peek();
        boolean filming = engine != null && engine.active() ? engine.isVideo() : video;
        boolean want = !live && !filming && am != null && PolitiqueShellPlugin.onEarpiece(am);
        try {
            if (want) {
                if (nearEar == null) {
                    PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                    if (pm == null || !pm.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return;
                    nearEar = pm.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "politique:call");
                    nearEar.setReferenceCounted(false);
                }
                if (!nearEar.isHeld()) nearEar.acquire(4 * 60 * 60 * 1000L);
            } else if (nearEar != null && nearEar.isHeld()) {
                nearEar.release();
            }
        } catch (Exception ignored) {
            // A phone without the sensor.
        }
    }

    /** The app was swiped away from the recent apps: the page, and the call with it, are gone. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        NativeCallEngine engine = NativeCallEngine.peek();
        if (engine != null && engine.active()) engine.finish("ended", true, "task-removed");
        NativeLive onAir = NativeLive.peek();
        if (onAir != null) onAir.stop(true);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (running == this) running = null;
        try {
            if (nearEar != null && nearEar.isHeld()) nearEar.release();
        } catch (Exception ignored) {
            // Already released.
        }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
