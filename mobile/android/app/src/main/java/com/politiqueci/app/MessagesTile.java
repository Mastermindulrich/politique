package com.politiqueci.app;

import org.json.JSONObject;

/** "Messages" in the phone's Quick Settings, with the number of unread conversations under it. */
public class MessagesTile extends PostTile {

    @Override
    protected String path() {
        return "/messages";
    }

    @Override
    protected int label() {
        return R.string.sc_messages;
    }

    @Override
    protected String subtitle() {
        JSONObject data = WidgetData.cached(this);
        JSONObject unread = data == null ? null : data.optJSONObject("unread");
        int n = unread == null ? 0 : unread.optInt("messages", 0);
        return n > 0 ? Shared.localized(this).getResources().getQuantityString(R.plurals.w_unread_short, n, n) : null;
    }
}
