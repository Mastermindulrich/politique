package com.politiqueci.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import java.util.Collections;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Incoming calls on Android: a full-screen, ringing call notification (like WhatsApp), shown even
 * on a locked phone. The server sends a data-only FCM message of type "call" (see lib/native-push.ts);
 * "call_cancel" stops the ringing when the caller hangs up or nobody answers.
 *
 * Answer opens the conversation with ?call=<id>&answer=1 and the site picks the call up by itself
 * (app/components/call/call-provider.tsx). Tapping the notification opens the site's ringing screen.
 */
public final class CallNotifier {

    static final String CHANNEL = "calls";
    static final String ACTION_ANSWER = "com.politiqueci.app.ANSWER_CALL";
    static final String ACTION_SHOW = "com.politiqueci.app.SHOW_CALL";
    static final String ACTION_DECLINE = "com.politiqueci.app.DECLINE_CALL";
    /** Same as RING_TIMEOUT on the site, plus a little margin. */
    static final long RING_MS = 50_000;

    /** Calls this phone already answered or declined: later rings of the same call stay silent. */
    private static final Set<String> done = Collections.synchronizedSet(new HashSet<>());

    private CallNotifier() {}

    static void markDone(String callId) {
        if (callId != null) done.add(callId);
    }

    static int idFor(String callId) {
        return ("call-" + callId).hashCode();
    }

    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        // The channel shows in the phone's notification settings, so it is named in the phone's
        // language: English when the phone is in English, French for everything else.
        boolean en = "en".equals(java.util.Locale.getDefault().getLanguage());
        String name = en ? "Calls" : "Appels";
        String about = en ? "Incoming voice and video calls" : "Appels audio et vidéo entrants";
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL);
        if (existing != null) {
            // A channel that exists keeps its sound and importance; its name and description may follow the language.
            if (!name.contentEquals(existing.getName())) {
                existing.setName(name);
                existing.setDescription(about);
                nm.createNotificationChannel(existing);
            }
            return;
        }
        NotificationChannel ch = new NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription(about);
        Uri ring = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        ch.setSound(ring, attrs);
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[] { 0, 800, 600, 800, 600 });
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    private static int piFlags() {
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    private static PendingIntent activity(Context ctx, String action, String callId, String url, int req) {
        Intent i = new Intent(ctx, MainActivity.class)
            .setAction(action)
            .putExtra("call_id", callId)
            .putExtra("url", url)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, req, i, piFlags());
    }

    static void ring(Context ctx, Map<String, String> d) {
        String callId = d.get("call_id");
        if (callId == null || callId.isEmpty() || done.contains(callId)) return;
        String url = d.get("url") != null ? d.get("url") : "/messages";
        String caller = d.get("caller") != null ? d.get("caller") : "POLITIQUE";
        String title = d.get("title") != null ? d.get("title") : caller;
        String body = d.get("body") != null ? d.get("body") : "";
        boolean video = "1".equals(d.get("video"));
        ensureChannel(ctx);

        int id = idFor(callId);
        PendingIntent answer = activity(ctx, ACTION_ANSWER, callId, url, id);
        PendingIntent show = activity(ctx, ACTION_SHOW, callId, url, id + 1);
        Intent declineIntent = new Intent(ctx, CallActionReceiver.class).setAction(ACTION_DECLINE).putExtra("call_id", callId);
        PendingIntent decline = PendingIntent.getBroadcast(ctx, id + 2, declineIntent, piFlags());

        Person person = new Person.Builder().setName(caller).setImportant(true).build();
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_politique)
            .setColor(0xFFF07C00)
            .setContentTitle(title)
            .setContentText(body)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            // The caller re-rings every few seconds: update the same notification without restarting the tone.
            .setOnlyAlertOnce(true)
            .setTimeoutAfter(RING_MS)
            .setContentIntent(show)
            .setFullScreenIntent(show, true)
            .addPerson(person)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(person, decline, answer).setIsVideo(video));
        if (Build.VERSION.SDK_INT < 26) {
            b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
            b.setVibrate(new long[] { 0, 800, 600, 800, 600 });
        }
        Notification n = b.build();
        // Keep ringing (sound and vibration repeat) until answered, declined or timed out.
        n.flags |= Notification.FLAG_INSISTENT;
        try {
            NotificationManagerCompat.from(ctx).notify(id, n);
        } catch (SecurityException e) {
            // Notifications not allowed on this phone: nothing to show.
        }
    }

    static void cancel(Context ctx, String callId) {
        if (callId == null) return;
        NotificationManagerCompat.from(ctx).cancel(idFor(callId));
    }

    /** The page to open for a call, on the same site the app is showing. */
    static String target(String serverUrl, String path, String callId, boolean answer) {
        Uri base = Uri.parse(serverUrl);
        String origin = base.getScheme() + "://" + base.getAuthority();
        String p = path != null && path.startsWith("/") ? path : "/messages";
        String sep = p.contains("?") ? "&" : "?";
        return origin + p + sep + "call=" + Uri.encode(callId) + (answer ? "&answer=1" : "");
    }
}
