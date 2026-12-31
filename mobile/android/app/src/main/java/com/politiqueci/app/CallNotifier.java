package com.politiqueci.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.drawable.IconCompat;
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

    /** Calls this phone answered or declined, and calls that are over: later rings of the same call stay silent. */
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
        // The channel shows in the phone's notification settings: named in the member's language on
        // POLITIQUE, or the phone's before anyone has signed in (Shared.lang).
        String name = Shared.text(ctx, R.string.ch_calls);
        String about = Shared.text(ctx, R.string.ch_calls_about);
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

    private static PendingIntent activity(Context ctx, String action, String callId, String url, String caller, int req) {
        Intent i = new Intent(ctx, MainActivity.class)
            .setAction(action)
            .putExtra("call_id", callId)
            .putExtra("url", url)
            .putExtra("caller", caller)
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
        PendingIntent answer = activity(ctx, ACTION_ANSWER, callId, url, caller, id);
        PendingIntent show = activity(ctx, ACTION_SHOW, callId, url, caller, id + 1);
        Intent declineIntent = new Intent(ctx, CallActionReceiver.class).setAction(ACTION_DECLINE).putExtra("call_id", callId).putExtra("url", url);
        PendingIntent decline = PendingIntent.getBroadcast(ctx, id + 2, declineIntent, piFlags());

        Person.Builder who = new Person.Builder().setName(caller).setImportant(true);
        // The caller's photo on the ringing screen, when it arrives quickly; the ring never waits long for it.
        Bitmap face = Shared.circle(Shared.photo(d.get("avatar"), 256, 2500), 192);
        if (face != null) who.setIcon(IconCompat.createWithBitmap(face));
        Person person = who.build();
        // The page clears the notifications it has read: this says that a ringing call is not one (lib/native.ts).
        Bundle kind = new Bundle();
        kind.putString("type", "call");
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_politique)
            .setColor(ContextCompat.getColor(ctx, R.color.notificationAccent))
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
            .addExtras(kind)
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

    /**
     * The caller gave up, or the call was answered on another device. Google does not deliver
     * messages in order: a ring sent just before the end can arrive after it, and without this mark
     * the phone started ringing again, for 50 seconds, for a call that no longer existed.
     */
    static void over(Context ctx, String callId) {
        markDone(callId);
        cancel(ctx, callId);
        MainActivity.callOverBeforePickedUp(callId);
    }

    /** The page to open for a call, on the same site the app is showing. */
    static String target(String serverUrl, String path, String callId, boolean answer) {
        Uri base = Uri.parse(serverUrl);
        return base.getScheme() + "://" + base.getAuthority() + path(path, callId, answer);
    }

    /** The same page as a path of the site: the conversation, with the call to ring or pick up. */
    static String path(String path, String callId, boolean answer) {
        String p = path != null && path.startsWith("/") && !path.startsWith("//") ? path : "/messages";
        String sep = p.contains("?") ? "&" : "?";
        return p + sep + "call=" + Uri.encode(callId) + (answer ? "&answer=1" : "");
    }
}
