package com.politiqueci.app;

import android.app.Notification;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;

/**
 * "Reply" and "Mark as read" on a message notification, without opening the app. Both go to the
 * site with the device token (app/api/app/reply and app/api/app/read), which checks everything the
 * app itself would: still a member of the conversation, not blocked, messages switched on.
 */
public class NotifyActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        final Context ctx = context.getApplicationContext();
        final String conversation = intent.getStringExtra("conversation");
        final String tag = intent.getStringExtra("tag");
        if (conversation == null || tag == null || !conversation.matches("[0-9a-fA-F-]{36}")) return;

        if (Notifier.ACTION_READ.equals(intent.getAction())) {
            NotificationManagerCompat.from(ctx).cancel(tag, 0);
            final PendingResult pending = goAsync();
            Shared.IO.execute(() -> {
                try {
                    Shared.postJson(ctx, "/api/app/read", "{\"conversation\":\"" + conversation + "\"}", 8000);
                } finally {
                    pending.finish();
                }
            });
            return;
        }
        if (!Notifier.ACTION_REPLY.equals(intent.getAction())) return;
        Bundle typed = RemoteInput.getResultsFromIntent(intent);
        CharSequence raw = typed == null ? null : typed.getCharSequence(Notifier.KEY_REPLY);
        final String text = raw == null ? "" : raw.toString().trim();
        if (text.isEmpty()) {
            settle(ctx, tag, conversation, null, false);
            return;
        }
        final PendingResult pending = goAsync();
        Shared.IO.execute(() -> {
            try {
                String body = "{\"conversation\":\"" + conversation + "\",\"text\":" + org.json.JSONObject.quote(text.length() > 4000 ? text.substring(0, 4000) : text) + "}";
                Shared.Response r = Shared.postJson(ctx, "/api/app/reply", body, 9000);
                settle(ctx, tag, conversation, text, r.code >= 200 && r.code < 300);
            } finally {
                pending.finish();
            }
        });
    }

    /**
     * Android shows a spinner on the notification until it is posted again. Sent: the reply joins
     * the conversation in the notification, quietly. Not sent: it says so, and the text is not lost
     * from sight.
     */
    private static void settle(Context ctx, String tag, String conversation, String text, boolean sent) {
        Notification before = Notifier.active(ctx, tag);
        if (before == null) return;
        NotificationCompat.MessagingStyle style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(before);
        if (style == null) return;
        if (sent && text != null) style.addMessage(text, System.currentTimeMillis(), style.getUser());
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, before)
            .setStyle(style)
            .setOnlyAlertOnce(true)
            .setSilent(true);
        if (!sent && text != null) b.setRemoteInputHistory(new CharSequence[] { Shared.text(ctx, R.string.reply_failed) });
        else b.setRemoteInputHistory(null);
        try {
            NotificationManagerCompat.from(ctx).notify(tag, 0, b.build());
        } catch (SecurityException ignored) {
            // Notifications were switched off in the meantime.
        }
    }
}
