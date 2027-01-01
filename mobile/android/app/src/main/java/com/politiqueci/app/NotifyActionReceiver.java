package com.politiqueci.app;

import android.app.Notification;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * "Reply" and "Mark as read" on a message notification, without opening the app. Both go to the
 * site with the device token (app/api/app/reply and app/api/app/read), which checks everything the
 * app itself would: still a member of the conversation, not blocked, messages switched on. What
 * cannot go now waits in ReplyQueue and goes by itself when the connection is back.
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
            // How far the member had seen, asked before the notification goes.
            final long seen = Notifier.newest(ctx, tag);
            NotificationManagerCompat.from(ctx).cancel(tag, 0);
            work(() -> {
                if (ReplyQueue.addRead(ctx, conversation, tag, seen)) ReplyQueue.flush(ctx);
            });
            return;
        }
        if (!Notifier.ACTION_REPLY.equals(intent.getAction())) return;
        Bundle typed = RemoteInput.getResultsFromIntent(intent);
        CharSequence raw = typed == null ? null : typed.getCharSequence(Notifier.KEY_REPLY);
        final String text = raw == null ? "" : raw.toString().trim();
        if (text.isEmpty()) {
            settle(ctx, tag, null, ReplyRules.Next.REFUSED);
            return;
        }
        work(() -> {
            if (ReplyQueue.add(ctx, conversation, tag, text)) ReplyQueue.flush(ctx);
            else settle(ctx, tag, text, ReplyRules.Next.REFUSED);
        });
    }

    /**
     * Android gives a notification's button about ten seconds. A slow network can take longer (or
     * another reply is on its way first): the button is let go in time, the sending carries on, and
     * the job set by ReplyQueue finishes it should Android stop the app.
     */
    private void work(Runnable what) {
        final PendingResult pending = goAsync();
        final AtomicBoolean finished = new AtomicBoolean();
        final Runnable letGo = () -> {
            if (finished.compareAndSet(false, true)) pending.finish();
        };
        new Handler(Looper.getMainLooper()).postDelayed(letGo, 9000);
        Shared.IO.execute(() -> {
            try {
                what.run();
            } finally {
                letGo.run();
            }
        });
    }

    /**
     * Android shows a spinner on the notification until it is posted again. Sent: the reply joins
     * the conversation in the notification, quietly. Waiting for the network, or refused: it says
     * so above the reply itself, so the text is never lost from sight. False when the notification is
     * no longer there.
     */
    static boolean settle(Context ctx, String tag, String text, ReplyRules.Next next) {
        Notification before = Notifier.active(ctx, tag);
        if (before == null) return false;
        NotificationCompat.MessagingStyle style = NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(before);
        if (style == null) return false;
        boolean sent = next == ReplyRules.Next.SENT;
        if (sent && text != null) style.addMessage(text, System.currentTimeMillis(), style.getUser());
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, before)
            .setStyle(style)
            .setOnlyAlertOnce(true)
            .setSilent(true);
        // Newest first: Android shows the state on top, the reply under it.
        if (!sent && text != null) b.setRemoteInputHistory(new CharSequence[] { Shared.text(ctx, next == ReplyRules.Next.LATER ? R.string.reply_waiting : R.string.reply_failed), text });
        else b.setRemoteInputHistory(null);
        try {
            NotificationManagerCompat.from(ctx).notify(tag, 0, b.build());
        } catch (SecurityException ignored) {
            // Notifications were switched off in the meantime.
        }
        return true;
    }
}
