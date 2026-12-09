package com.politiqueci.app;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;
import androidx.core.content.LocusIdCompat;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The member's conversations as Android knows them: one long-lived shortcut per conversation.
 *
 * Android builds three things on these shortcuts:
 * - the share sheet of every app lists them as people, and what is shared goes straight into the
 *   conversation that is tapped (res/xml/shortcuts.xml, then ShareActivity);
 * - a message notification that names one is filed under "Conversations" in the shade, with the
 *   priority and bubble settings the member chooses per person (Notifier);
 * - the bubble of a conversation (BubbleActivity).
 *
 * They come from two places: each message notification (the sender, at once), and the list the
 * site gives of the conversations used last (/api/app/conversations), asked again at most every
 * quarter of an hour while the app is in use. They stay out of the app icon's long-press menu
 * where the phone allows it, and leave the phone when the member signs out.
 */
final class Conversations {

    /** Must match the share target declared in res/xml/shortcuts.xml. */
    static final String CATEGORY = "com.politiqueci.app.category.CONVERSATION";
    static final String PREFIX = "conv-";

    private static final String KEY_SYNCED = "conversations-synced";
    private static final long STALE = 15 * 60 * 1000L;
    private static final int MAX = 6;
    private static final Set<String> CATEGORIES = Collections.singleton(CATEGORY);

    private Conversations() {}

    /** "conv-<id>" to the conversation's id, or null when it is not one of ours. */
    static String idOf(String shortcut) {
        if (shortcut == null || !shortcut.startsWith(PREFIX)) return null;
        String id = shortcut.substring(PREFIX.length());
        return id.matches("[0-9a-fA-F-]{36}") ? id : null;
    }

    static String path(String conversation) {
        return "/messages/" + conversation;
    }

    /**
     * Tells Android about a conversation, or refreshes what it knows. `person` is the other member
     * of a one-to-one conversation (null for a group). Returns the shortcut's id, or null when the
     * phone has no shortcuts.
     */
    static String push(Context ctx, String conversation, String label, Person person, Bitmap face, int rank) {
        String id = PREFIX + conversation;
        try {
            ShortcutInfoCompat.Builder s = new ShortcutInfoCompat.Builder(ctx, id)
                .setShortLabel(label == null || label.isEmpty() ? "POLITIQUE" : label)
                .setLongLived(true)
                .setIsConversation()
                .setCategories(CATEGORIES)
                .setRank(20 + rank)
                .setLocusId(new LocusIdCompat(id))
                .setIntent(Shared.open(ctx, path(conversation)).setAction(Intent.ACTION_VIEW));
            if (face != null) {
                s.setIcon(IconCompat.createWithBitmap(face));
                keepFace(ctx, conversation, face);
            }
            if (person != null) s.setPerson(person);
            if (Build.VERSION.SDK_INT >= 33) s.setExcludedFromSurfaces(ShortcutInfoCompat.SURFACE_LAUNCHER);
            ShortcutManagerCompat.pushDynamicShortcut(ctx, s.build());
            return id;
        } catch (Exception e) {
            return null;
        }
    }

    /** The member wrote in this conversation: Android puts the people written to most first in its share sheet. */
    static void used(Context ctx, String conversation) {
        try {
            ShortcutManagerCompat.reportShortcutUsed(ctx, PREFIX + conversation);
        } catch (Exception ignored) {
            // No shortcuts on this phone.
        }
    }

    /** The name Android has for a conversation, or null when it no longer knows it. */
    static String label(Context ctx, String conversation) {
        try {
            int all = ShortcutManagerCompat.FLAG_MATCH_DYNAMIC | ShortcutManagerCompat.FLAG_MATCH_CACHED | ShortcutManagerCompat.FLAG_MATCH_PINNED;
            for (ShortcutInfoCompat s : ShortcutManagerCompat.getShortcuts(ctx, all)) {
                if (s.getId().equals(PREFIX + conversation)) return s.getShortLabel() == null ? null : s.getShortLabel().toString();
            }
        } catch (Exception ignored) {
            // No shortcuts on this phone.
        }
        return null;
    }

    // ---------------------------------------------------------------------------------------
    // The list from the site
    // ---------------------------------------------------------------------------------------

    /** Asks the site again when the last answer is older than a quarter of an hour. Any thread. */
    static void syncIfStale(Context context) {
        final Context ctx = context.getApplicationContext();
        if (!Shared.signedIn(ctx)) return;
        if (Math.abs(System.currentTimeMillis() - Shared.prefs(ctx).getLong(KEY_SYNCED, 0)) < STALE) return;
        Shared.prefs(ctx).edit().putLong(KEY_SYNCED, System.currentTimeMillis()).apply();
        Shared.IO.execute(() -> sync(ctx));
    }

    /** The next syncIfStale asks the site whatever the time of the last answer. */
    static void forget(Context ctx) {
        Shared.prefs(ctx).edit().remove(KEY_SYNCED).apply();
    }

    /** Asks the site now. Background thread only. */
    static void sync(Context ctx) {
        try {
            Shared.Response r = Shared.get(ctx, "/api/app/conversations", 10000);
            if (r.code != 200) return;
            JSONArray list = new JSONObject(r.body).optJSONArray("conversations");
            if (list == null) return;
            int accent = ContextCompat.getColor(ctx, R.color.notificationAccent);
            Set<String> listed = new HashSet<>();
            // The first of the list is pushed last: Android keeps the most recently pushed ones.
            for (int i = Math.min(list.length(), MAX) - 1; i >= 0; i--) {
                JSONObject c = list.optJSONObject(i);
                String id = c == null ? null : idOf(PREFIX + c.optString("id", ""));
                if (id == null) continue;
                String name = c.optString("name", "");
                boolean group = c.optBoolean("group", false);
                String avatar = c.isNull("avatar") ? null : c.optString("avatar", null);
                Bitmap face = Shared.circle(Shared.photo(avatar, 256, 4000), 192);
                if (face == null) face = Shared.initial(name, 192, accent, 0xFFFFFFFF);
                Person person = group ? null : new Person.Builder().setName(name).setKey(PREFIX + id).setIcon(IconCompat.createWithBitmap(face)).setImportant(true).build();
                if (push(ctx, id, name, person, face, i) != null) listed.add(id);
            }
            // Faces of conversations Android no longer lists are not kept.
            File[] files = dir(ctx).listFiles();
            if (files != null) for (File f : files) if (!listed.contains(f.getName().replace(".png", "")) && label(ctx, f.getName().replace(".png", "")) == null) f.delete();
        } catch (Exception ignored) {
            // The next launch asks again.
        }
    }

    /** Signed out: the account's people leave the phone's share sheet and its conversation list. */
    static void clear(Context ctx) {
        try {
            Shared.prefs(ctx).edit().remove(KEY_SYNCED).apply();
            List<String> ids = new ArrayList<>();
            int all = ShortcutManagerCompat.FLAG_MATCH_DYNAMIC | ShortcutManagerCompat.FLAG_MATCH_CACHED | ShortcutManagerCompat.FLAG_MATCH_PINNED;
            for (ShortcutInfoCompat s : ShortcutManagerCompat.getShortcuts(ctx, all)) if (s.getId().startsWith(PREFIX)) ids.add(s.getId());
            if (!ids.isEmpty()) {
                ShortcutManagerCompat.removeDynamicShortcuts(ctx, ids);
                ShortcutManagerCompat.removeLongLivedShortcuts(ctx, ids);
            }
        } catch (Exception ignored) {
            // Nothing to forget.
        }
        File[] files = dir(ctx).listFiles();
        if (files != null) for (File f : files) f.delete();
    }

    // ---------------------------------------------------------------------------------------
    // Faces, kept for the share sheet's own header (Android does not hand a shortcut's picture back)
    // ---------------------------------------------------------------------------------------

    private static File dir(Context ctx) {
        File d = new File(ctx.getCacheDir(), "conversations");
        d.mkdirs();
        return d;
    }

    private static void keepFace(Context ctx, String conversation, Bitmap face) {
        try (FileOutputStream out = new FileOutputStream(new File(dir(ctx), conversation + ".png"))) {
            face.compress(Bitmap.CompressFormat.PNG, 100, out);
        } catch (Exception ignored) {
            // The header then shows the initial.
        }
    }

    static Bitmap face(Context ctx, String conversation) {
        try {
            File f = new File(dir(ctx), conversation + ".png");
            return f.exists() ? BitmapFactory.decodeFile(f.getPath()) : null;
        } catch (Exception | OutOfMemoryError e) {
            return null;
        }
    }
}
