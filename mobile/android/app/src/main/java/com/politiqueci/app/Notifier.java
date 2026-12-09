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
import androidx.core.content.pm.ShortcutInfoCompat;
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
    private static final String CONV_PREFIX = "conv-";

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

    static String conversationOf(String tag) {
        if (tag == null || !tag.startsWith(CONV_PREFIX)) return null;
        String id = tag.substring(CONV_PREFIX.length());
        return id.matches("[0-9a-fA-F-]{36}") ? id : null;
    }

    private static int flags(boolean mutable) {
        // The reply action carries the typed text back: Android needs that one intent to be mutable.
        return PendingIntent.FLAG_UPDATE_CURRENT | (mutable && Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : PendingIntent.FLAG_IMMUTABLE);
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
        // The sender's second tick: the message reached this phone.
        if (conversation != null && Shared.signedIn(ctx)) Shared.postJson(ctx, "/api/app/delivered", "{\"conversation\":\"" + conversation + "\"}", 6000);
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

        String shortcut = conversationShortcut(ctx, conversation, group ? title : senderName, group ? null : sender, face, url);
        NotificationCompat.Builder b = base(ctx, CH_MESSAGES, url, "message", tag)
            .setStyle(style)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setLargeIcon(group ? null : face)
            .addPerson(sender);
        if (shortcut != null) b.setShortcutId(shortcut).setLocusId(new LocusIdCompat(shortcut));
        if (Shared.signedIn(ctx)) addActions(ctx, b, conversation, tag);
        number(b, d);
        return b.build();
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

    /**
     * Android files a notification under "Conversations" (with the person's photo, priority and
     * bubbles settings per person) only when it points at a long-lived shortcut for that person.
     * These shortcuts stay out of the app icon's long-press menu where the phone allows it.
     */
    private static String conversationShortcut(Context ctx, String conversation, String label, Person person, Bitmap face, String url) {
        String id = CONV_PREFIX + conversation;
        try {
            ShortcutInfoCompat.Builder s = new ShortcutInfoCompat.Builder(ctx, id)
                .setShortLabel(label.isEmpty() ? "POLITIQUE" : label)
                .setLongLived(true)
                .setIsConversation()
                .setRank(20)
                .setLocusId(new LocusIdCompat(id))
                .setIcon(IconCompat.createWithBitmap(face))
                .setIntent(Shared.open(ctx, url).setAction(Intent.ACTION_VIEW));
            if (person != null) s.setPerson(person);
            if (Build.VERSION.SDK_INT >= 33) s.setExcludedFromSurfaces(ShortcutInfoCompat.SURFACE_LAUNCHER);
            ShortcutManagerCompat.pushDynamicShortcut(ctx, s.build());
            return id;
        } catch (Exception e) {
            return null;
        }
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
            ShortcutManagerCompat.removeAllDynamicShortcuts(ctx);
            if (Build.VERSION.SDK_INT >= 30) {
                java.util.List<String> ids = new java.util.ArrayList<>();
                for (ShortcutInfoCompat s : ShortcutManagerCompat.getShortcuts(ctx, ShortcutManagerCompat.FLAG_MATCH_CACHED)) if (s.getId().startsWith(CONV_PREFIX)) ids.add(s.getId());
                if (!ids.isEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(ctx, ids);
            }
        } catch (Exception ignored) {
            // Nothing to clear.
        }
    }

    private static String orEmpty(String s) {
        return s == null ? "" : s;
    }
}
