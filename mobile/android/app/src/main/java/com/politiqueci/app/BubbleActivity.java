package com.politiqueci.app;

import android.net.Uri;
import android.os.Bundle;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.getcapacitor.Bridge;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * One conversation in a bubble: the floating circle Android offers for a person's messages
 * (long-press a message notification, "Bubble this conversation"). Tapping the circle opens this
 * screen over whatever app the member is in.
 *
 * It is the app's own screen (MainActivity) started on the conversation, so the conversation looks
 * and works as in the app. The page knows it is in a bubble from the web view's name
 * (USER_AGENT; lib/native.ts, inBubble) and leaves out what belongs to the full app: the tab bar,
 * calls, the guided tour. Back closes what is open in the page, then folds the bubble.
 *
 * Notifier.java attaches the bubble to the conversation's notification; the manifest marks this
 * screen as resizable and embeddable, which Android requires of a bubble.
 */
public class BubbleActivity extends MainActivity {

    /** Added to the web view's user agent in a bubble. The site looks for "PolitiqueBubble/". */
    static final String USER_AGENT = "PolitiqueBubble/1";

    /** The conversations whose bubble is open right now. */
    private static final Set<String> OPEN = Collections.synchronizedSet(new HashSet<>());

    /** True while this conversation's bubble is open: its new messages show in it, so the phone need not ring again. */
    static boolean showing(String conversation) {
        return conversation != null && OPEN.contains(conversation);
    }

    private String conversation() {
        Uri data = getIntent() == null ? null : getIntent().getData();
        String path = data == null ? null : data.getPath();
        return path == null || !path.startsWith("/messages/") ? null : Conversations.idOf(Conversations.PREFIX + path.substring("/messages/".length()));
    }

    @Override
    boolean bubble() {
        return true;
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The push plugin talks to the last page that loaded it. That must stay the app's own
        // page: a bubble comes and goes.
        Bridge app = PushNotificationsPlugin.staticBridge;
        super.onCreate(savedInstanceState);
        MainActivity main = MainActivity.current();
        if (app != null && main != null && main.getBridge() == app) PushNotificationsPlugin.staticBridge = app;
    }

    @Override
    public void onResume() {
        super.onResume();
        String c = conversation();
        if (c != null) OPEN.add(c);
    }

    @Override
    public void onPause() {
        String c = conversation();
        if (c != null) OPEN.remove(c);
        super.onPause();
    }

    /** Back with nothing left open in the page: Android folds the bubble back into its circle. */
    @Override
    void leave() {
        systemBack();
    }

    @Override
    public void onDestroy() {
        Bridge mine = getBridge();
        super.onDestroy();
        if (mine != null && PushNotificationsPlugin.staticBridge == mine) {
            MainActivity main = MainActivity.current();
            PushNotificationsPlugin.staticBridge = main == null ? null : main.getBridge();
        }
    }
}
