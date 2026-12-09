package com.politiqueci.app;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * "Publier" in the phone's Quick Settings (the panel pulled down from the top of the screen): one
 * tap from anywhere opens POLITIQUE on the composer. The member adds it from the panel's edit
 * screen. The iPhone twin is the Control Center control in PolitiqueWidgets.swift.
 */
public class PostTile extends TileService {

    /** The page of the site this tile opens. */
    protected String path() {
        return "/accueil?publier=1";
    }

    protected int label() {
        return R.string.sc_post;
    }

    /** A second line under the label (Android 10 and later), or null. */
    protected String subtitle() {
        return null;
    }

    @Override
    public void onStartListening() {
        super.onStartListening();
        Tile tile = getQsTile();
        if (tile == null) return;
        // A button, not a switch: never shown as "on".
        tile.setState(Tile.STATE_INACTIVE);
        tile.setLabel(Shared.text(this, label()));
        if (Build.VERSION.SDK_INT >= 29) tile.setSubtitle(subtitle());
        tile.updateTile();
    }

    @Override
    public void onClick() {
        super.onClick();
        if (isLocked()) unlockAndRun(this::open);
        else open();
    }

    @SuppressWarnings("deprecation")
    private void open() {
        Intent i = Shared.open(this, path());
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startActivityAndCollapse(PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            } else {
                startActivityAndCollapse(i);
            }
        } catch (Exception ignored) {
            // The panel refused: nothing opens, nothing breaks.
        }
    }
}
