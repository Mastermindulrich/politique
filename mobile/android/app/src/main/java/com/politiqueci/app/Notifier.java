package com.politiqueci.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;
import androidx.core.content.ContextCompat;
import androidx.core.content.LocusIdCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import java.util.Map;

/**
 * Notifications drawn by the app itself, the Android way.
 *
 * The server sends this build its notifications as data (lib/native-push.ts, "native2" devices) and
 * the app builds them here, which is what makes these possible:
 * - a private message is a real Android conversation: the sender's photo, the last messages of the
 *   conversation stacked in one notification, "Reply" typed straight from the banner and "Mark as
 *   read", and a place in the phone's Conversations section;
 * - the member can keep a conversation as a bubble over other apps (BubbleActivity): Android
 *   offers it on the notification, per person, on Android 11 and later;
 * - a notification about a post shows the post's photo when it is expanded;
 * - the sender sees the second tick as soon as the message reaches the phone.
 *
 * While the app is on screen nothing is shown here: the page has its own banner.
 * The iPhone twin is mobile/ios/App/PolitiqueNotificationService/NotificationService.swift.
 */
final class Notifier {

    static final String CH_MESSAGES = "messages";
    static final String CH_GENERAL = "general";
    static final String ACTION_REPLY = "com.politiqueci.app.REPLY";
    static final String ACTION_READ = "com.politiqueci.app.MARK_READ";
    static final String KEY_REPLY = "reply";

    private Notifier() {}

    /** The channels show in the phone's settings; same ids and importance as the page creates (lib/native.ts). */
    static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        Context text = Shared.localized(ctx);
        NotificationChannel messages = new NotificationChannel(CH_MESSAGES, text.getString(R.string.ch_messages), NotificationManager.IMPORTANCE_HIGH);
        messages.setDescription(text.getString(R.string.ch_messages_about));
        messages.enableVibration(true);
        messages.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(messages);
        NotificationChannel general = new NotificationChannel(CH_GENERAL, text.getString(R.string.ch_general), NotificationManager.IMPORTANCE_HIGH);
        general.setDescription(text.getString(R.string.ch_general_about));
        general.enableVibration(true);
        general.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(general);
    }

    /** The conversation a notification's tag ("conv-<id>") stands for. */
    static String conversationOf(String tag) {
        return Conversations.idOf(tag);
    }

    private static int flags(boolean mutable) {
        // The reply action carries the typed text back, and Android completes a bubble's intent:
        // those must stay mutable. Before Android 12 that is what an intent is when nothing is said;
        // from 12 on it has to be said.
        if (mutable) return PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        return PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
    }

    private static NotificationCompat.Builder base(Context ctx, String channel, String url, String type, String tag) {
        Bundle extras = new Bundle();
        // Read back by the page to clear what was read (lib/native.ts, clearDelivered).
        extras.putString("url", url);
        extras.putString("type", type);
        extras.putString("tag", tag);
        PendingIntent open = PendingIntent.getActivity(ctx, tag.hashCode(), Shared.open(ctx, url), flags(false));
        return new NotificationCompat.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_stat_politique)
            .setColor(ContextCompat.getColor(ctx, R.color.notificationAccent))
            .setAutoCancel(true)
            .setContentIntent(open)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .addExtras(extras);
    }

    /** One notification from the server's data. Runs on Firebase's background thread. */
    static void show(Context ctx, Map<String, String> d) {
        String title = orEmpty(d.get("title"));
        String body = orEmpty(d.get("body"));
        String url = d.get("url");
        if (url == null || !url.startsWith("/") || url.startsWith("//")) url = "/notifications";
        String type = orEmpty(d.get("type"));
        String tag = d.get("tag") == null || d.get("tag").isEmpty() ? url : d.get("tag");
        if (title.isEmpty() && body.isEmpty()) return;
        ensureChannels(ctx);

        String conversation = "message".equals(type) ? conversationOf(tag) : null;
        Notification n = conversation != null ? message(ctx, d, conversation, title, body, url, tag) : activity(ctx, d, title, body, url, type, tag);
        try {
            NotificationManagerCompat.from(ctx).notify(tag, 0, n);
        } catch (SecurityException e) {
            return; // Notifications are switched off for POLITIQUE on this phone.
        }
        // A message came in, so there is a network: replies that were waiting for one go too.
        ReplyQueue.resume(ctx);
        // The sender's second tick: the message reached this phone.
        if (conversation != null && Shared.signedIn(ctx)) Shared.postJson(ctx, "/api/app/delivered", "{\"conversation\":\"" + conversation + "\"}", 6000);
    }

    /**
     * A reply that waited for the network (ReplyQueue) was refused in the end, and the notification it
     * was typed in is gone: said on its own, with the text, and a tap opens the conversation.
     */
    static void notSent(Context ctx, String conversation, String tag, String text) {
        ensureChannels(ctx);
        String title = Shared.text(ctx, R.string.reply_failed);
        Notification n = base(ctx, CH_MESSAGES, Conversations.path(conversation), "message", tag)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setCategory(NotificationCompat.CATEGORY_ERROR)
            .build();
        try {
            NotificationManagerCompat.from(ctx).notify(tag, 0, n);
        } catch (SecurityException ignored) {
            // Notifications are switched off for POLITIQUE on this phone.
        }
    }

    /** What the share sheet was still sending when the member left it did not go, or not to everyone (ShareQueue). */
    static void shareLost(Context ctx, ShareQueue.Share s, String why) {
        ensureChannels(ctx);
        String path = !s.message ? "/accueil" : s.to.size() == 1 ? Conversations.path(s.to.get(0)) : "/messages";
        String tag = "share-" + s.key;
        NotificationCompat.Builder b = base(ctx, s.message ? CH_MESSAGES : CH_GENERAL, path, "share", tag)
            .setContentTitle(why)
            .setCategory(NotificationCompat.CATEGORY_ERROR);
        // Their words, so they can be sent again.
        if (!s.text.isEmpty()) b.setContentText(s.text).setStyle(new NotificationCompat.BigTextStyle().bigText(s.text));
        try {
            NotificationManagerCompat.from(ctx).notify(tag, 0, b.build());
        } catch (SecurityException ignored) {
            // Notifications are switched off for POLITIQUE on this phone.
        }
    }

    private static Bitmap face(Context ctx, String avatarUrl, String name) {
        Bitmap photo = Shared.circle(Shared.photo(avatarUrl, 256, 4000), 192);
        return photo != null ? photo : Shared.initial(name, 192, ContextCompat.getColor(ctx, R.color.notificationAccent), 0xFFFFFFFF);
    }

    private static Person me(Context ctx) {
        return new Person.Builder().setName(Shared.text(ctx, R.string.you)).setKey("me").build();
    }

    /** A private message: a conversation notification, added to the one already showing for that conversation. */
    private static Notification message(Context ctx, Map<String, String> d, String conversation, String title, String body, String url, String tag) {
        String senderName = orEmpty(d.get("sender_name"));
        boolean group = "1".equals(d.get("group"));
        if (senderName.isEmpty()) senderName = title;
        String text = body;
        // A group's line arrives as "Awa : On se voit samedi"; the name is already beside the message here.
        if (group) {
            int cut = body.indexOf(" : ");
            if (cut > 0 && cut < 40) text = body.substring(cut + 3);
        }
        Bitmap face = face(ctx, d.get("sender_avatar"), senderName);
        Person sender = new Person.Builder()
            .setName(senderName)
            .setKey(orEmpty(d.get("sender_id")).isEmpty() ? senderName : d.get("sender_id"))
            .setIcon(IconCompat.createWithBitmap(face))
            .setImportant(true)
            .build();

        NotificationCompat.MessagingStyle style = existing(ctx, tag);
        if (style == null) style = new NotificationCompat.MessagingStyle(me(ctx));
        if (group) {
            style.setGroupConversation(true);
            style.setConversationTitle(title);
        }
        style.addMessage(text, System.currentTimeMillis(), sender);

        // A group keeps the picture Android already has for it; the sender's face is not the group's.
        Bitmap icon = group ? Conversations.face(ctx, conversation) : face;
        if (icon == null) icon = Shared.initial(title, 192, ContextCompat.getColor(ctx, R.color.notificationAccent), 0xFFFFFFFF);
        String shortcut = Conversations.push(ctx, conversation, group ? title : senderName, group ? null : sender, icon, 0);
        NotificationCompat.Builder b = base(ctx, CH_MESSAGES, url, "message", tag)
            .setStyle(style)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setLargeIcon(group ? null : face)
            .addPerson(sender);
        if (shortcut != null) {
            b.setShortcutId(shortcut).setLocusId(new LocusIdCompat(shortcut));
            // The server can switch bubbles off for everyone (FCM_BUBBLES=off sends bubble "0").
            if (Build.VERSION.SDK_INT >= 30 && !"0".equals(d.get("bubble"))) bubble(ctx, b, conversation, tag, icon);
        }
        if (Shared.signedIn(ctx)) addActions(ctx, b, conversation, tag);
        // The conversation's bubble is open on it: the message appears there, without ringing again.
        if (BubbleActivity.showing(conversation)) b.setOnlyAlertOnce(true);
        number(b, d);
        return b.build();
    }

    /**
     * Lets Android show this conversation as a bubble when the member asks for it (never by
     * itself). The circle shows the person's photo; opening it starts BubbleActivity on the
     * conversation.
     */
    private static void bubble(Context ctx, NotificationCompat.Builder b, String conversation, String tag, Bitmap face) {
        try {
            Intent open = new Intent(Intent.ACTION_VIEW, Shared.page(Conversations.path(conversation)), ctx, BubbleActivity.class);
            // Android fills in details of its own when it opens a bubble: this intent must stay mutable.
            PendingIntent screen = PendingIntent.getActivity(ctx, tag.hashCode(), open, flags(true));
            Bitmap circle = Shared.adaptive(face, ContextCompat.getColor(ctx, R.color.notificationAccent));
            if (circle == null) return;
            b.setBubbleMetadata(new NotificationCompat.BubbleMetadata.Builder(screen, IconCompat.createWithAdaptiveBitmap(circle)).setDesiredHeight(640).build());
        } catch (Exception ignored) {
            // No bubble on this phone: the notification is complete without it.
        }
    }

    static void addActions(Context ctx, NotificationCompat.Builder b, String conversation, String tag) {
        Context text = Shared.localized(ctx);
        Intent reply = new Intent(ctx, NotifyActionReceiver.class).setAction(ACTION_REPLY).putExtra("conversation", conversation).putExtra("tag", tag);
        RemoteInput input = new RemoteInput.Builder(KEY_REPLY).setLabel(text.getString(R.string.reply_hint)).build();
        b.addAction(
            new NotificationCompat.Action.Builder(R.drawable.ic_reply, text.getString(R.string.reply), PendingIntent.getBroadcast(ctx, tag.hashCode(), reply, flags(true)))
                .addRemoteInput(input)
                .setAllowGeneratedReplies(true)
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
                .setShowsUserInterface(false)
                .build()
        );
        Intent read = new Intent(ctx, NotifyActionReceiver.class).setAction(ACTION_READ).putExtra("conversation", conversation).putExtra("tag", tag);
        b.addAction(
            new NotificationCompat.Action.Builder(R.drawable.ic_done, text.getString(R.string.mark_read), PendingIntent.getBroadcast(ctx, tag.hashCode() + 1, read, flags(false)))
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
                .setShowsUserInterface(false)
                .build()
        );
    }

    /** The messages already shown for this conversation, so the new one is added under them. */
    static NotificationCompat.MessagingStyle existing(Context ctx, String tag) {
        Notification n = active(ctx, tag);
        return n == null ? null : NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(n);
    }

    /** When the newest message shown for this conversation reached the phone; 0 when that cannot be known. */
    static long newest(Context ctx, String tag) {
        NotificationCompat.MessagingStyle style = existing(ctx, tag);
        long at = 0;
        if (style != null) for (NotificationCompat.MessagingStyle.Message m : style.getMessages()) at = Math.max(at, m.getTimestamp());
        return at;
    }

    static Notification active(Context ctx, String tag) {
        if (Build.VERSION.SDK_INT < 23) return null;
        try {
            NotificationManager nm = ctx.getSystemService(NotificationManager.class);
            if (nm == null) return null;
            for (StatusBarNotification s : nm.getActiveNotifications()) {
                if (tag.equals(s.getTag()) && s.getId() == 0) return s.getNotification();
            }
        } catch (Exception ignored) {
            // The list could not be read: start a fresh notification.
        }
        return null;
    }

    /** Everything else: a reply, a mention, an alert of the commune... with the post's photo when there is one. */
    private static Notification activity(Context ctx, Map<String, String> d, String title, String body, String url, String type, String tag) {
        NotificationCompat.Builder b = base(ctx, CH_GENERAL, url, type, tag).setContentTitle(title).setContentText(body).setCategory(category(type));
        String senderName = orEmpty(d.get("sender_name"));
        Bitmap face = orEmpty(d.get("sender_avatar")).isEmpty() ? null : Shared.circle(Shared.photo(d.get("sender_avatar"), 256, 4000), 192);
        if (face != null) b.setLargeIcon(face);
        if (!senderName.isEmpty()) b.addPerson(new Person.Builder().setName(senderName).build());
        Bitmap picture = Shared.photo(d.get("image"), 1024, 5000);
        if (picture != null) {
            // Small beside the text while closed, full width once expanded.
            if (face == null) b.setLargeIcon(picture);
            b.setStyle(new NotificationCompat.BigPictureStyle().bigPicture(picture).bigLargeIcon((Bitmap) null).setSummaryText(body));
        } else {
            b.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        }
        number(b, d);
        return b.build();
    }

    private static String category(String type) {
        if ("alert".equals(type) || "pharmacy".equals(type) || "price".equals(type)) return NotificationCompat.CATEGORY_RECOMMENDATION;
        if ("reminder".equals(type)) return NotificationCompat.CATEGORY_REMINDER;
        return NotificationCompat.CATEGORY_SOCIAL;
    }

    private static void number(NotificationCompat.Builder b, Map<String, String> d) {
        try {
            int badge = Integer.parseInt(orEmpty(d.get("badge")));
            if (badge > 0) b.setNumber(badge);
        } catch (NumberFormatException ignored) {
            // No count sent.
        }
    }

    /** Signed out: nothing of the account stays in the shade, and its people leave the phone's conversation list. */
    static void clearAll(Context ctx) {
        try {
            NotificationManagerCompat.from(ctx).cancelAll();
            Conversations.clear(ctx);
            ShortcutManagerCompat.removeAllDynamicShortcuts(ctx);
        } catch (Exception ignored) {
            // Nothing to clear.
        }
    }

    private static String orEmpty(String s) {
        return s == null ? "" : s;
    }
}
