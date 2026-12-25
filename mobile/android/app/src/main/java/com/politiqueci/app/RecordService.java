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
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * Keeps a voice note recording when the member turns the screen off or switches app.
 *
 * Since Android 9 an app that is no longer on screen hears only silence from the microphone,
 * unless it shows a "microphone" foreground service: without this, a voice note recorded with the
 * phone in the pocket came out as minutes of silence (the iPhone app keeps recording with its
 * audio background mode). Chat apps show the same quiet "Recording" notification. Started by
 * PolitiqueMediaPlugin when a recording begins (the app is on screen then, so Android allows it)
 * and stopped when it is sent, cancelled or cut at 5 minutes.
 */
public class RecordService extends Service {

    private static final String CHANNEL = "voice_note";
    private static final int ID = 0x70C412;

    private static RecordService running;

    /** True when the recording will keep its microphone in the background. */
    static boolean start(Context ctx) {
        if (running != null) return true;
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return false;
        try {
            ctx.startService(new Intent(ctx, RecordService.class));
            return true;
        } catch (Exception e) {
            // Not on screen right now: Android refuses; the note still records while the app is shown.
            return false;
        }
    }

    static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, RecordService.class));
        } catch (Exception ignored) {
            // Already gone.
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            // Restarted by Android after the app was closed: the recording is gone with it.
            stopSelf();
            return START_NOT_STICKY;
        }
        running = this;
        Context text = Shared.localized(this);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, text.getString(R.string.ch_recording), NotificationManager.IMPORTANCE_LOW);
                ch.setDescription(text.getString(R.string.ch_recording_about));
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
        PendingIntent open = PendingIntent.getActivity(
            this,
            43,
            new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_politique)
            .setColor(ContextCompat.getColor(this, R.color.notificationAccent))
            .setContentText(text.getString(R.string.recording_ongoing))
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(true)
            .setWhen(System.currentTimeMillis())
            .setUsesChronometer(true)
            .setContentIntent(open)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
        try {
            ServiceCompat.startForeground(this, ID, n, Build.VERSION.SDK_INT >= 30 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE : 0);
        } catch (Exception e) {
            // Refused (permission taken back): the note records while the app is on screen.
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    /** Swiped away from the recent apps: the page and its recording are gone. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (running == this) running = null;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
