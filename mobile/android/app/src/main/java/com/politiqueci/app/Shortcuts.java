package com.politiqueci.app;

import android.content.Context;
import android.content.Intent;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import java.util.ArrayList;
import java.util.List;

/**
 * The menu of a long press on the app icon: Publier, Messages, Rechercher, Ma commune. Each one can
 * also be dragged out as its own icon on the home screen.
 *
 * Written from code, not from a fixed file, so that the labels are in the member's language on
 * POLITIQUE (the same rule as the iPhone app's quick actions, SceneDelegate.swift). They open the
 * page like a tapped politique-ci.com link (MainActivity).
 */
final class Shortcuts {

    private Shortcuts() {}

    static void refresh(Context context) {
        final Context ctx = context.getApplicationContext();
        Shared.IO.execute(() -> {
            try {
                Context text = Shared.localized(ctx);
                List<ShortcutInfoCompat> list = new ArrayList<>();
                list.add(make(ctx, text, "post", R.string.sc_post, R.string.sc_post_long, R.drawable.sc_post, "/accueil?publier=1", 0));
                list.add(make(ctx, text, "messages", R.string.sc_messages, R.string.sc_messages, R.drawable.sc_messages, "/messages", 1));
                list.add(make(ctx, text, "search", R.string.sc_search, R.string.sc_search, R.drawable.sc_search, "/explorer", 2));
                list.add(make(ctx, text, "commune", R.string.sc_commune, R.string.sc_commune, R.drawable.sc_commune, "/ma-commune", 3));
                ShortcutManagerCompat.addDynamicShortcuts(ctx, list);
            } catch (Exception ignored) {
                // A launcher without shortcuts.
            }
        });
    }

    private static ShortcutInfoCompat make(Context ctx, Context text, String id, int label, int longLabel, int icon, String path, int rank) {
        return new ShortcutInfoCompat.Builder(ctx, id)
            .setShortLabel(text.getString(label))
            .setLongLabel(text.getString(longLabel))
            .setIcon(IconCompat.createWithResource(ctx, icon))
            .setRank(rank)
            .setIntent(Shared.open(ctx, path).setAction(Intent.ACTION_VIEW))
            .build();
    }
}
