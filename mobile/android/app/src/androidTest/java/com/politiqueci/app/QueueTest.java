package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.Instrumentation;
import android.app.Notification;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.FileInputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.function.BooleanSupplier;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * "Mark as read" on a message notification while the phone has no connection: the real button of
 * the real notification, the network really cut. The member's token is made up, so once the network is
 * back the site refuses the mark (401) and nobody's conversation is touched: that the mark leaves the
 * phone's list then is the proof that it was sent. Run by smoke/emulator-smoke.sh.
 */
@RunWith(AndroidJUnit4.class)
public class QueueTest {
    private static final String TAG = "QueueTest";
    private static final String CONVERSATION = "11111111-1111-4111-8111-111111111111";
    private static final String NOTE = "conv-" + CONVERSATION;

    private Instrumentation phone;
    private Context app;

    @Before
    public void open() throws Exception {
        phone = InstrumentationRegistry.getInstrumentation();
        app = phone.getTargetContext();
        if (Build.VERSION.SDK_INT >= 33) phone.getUiAutomation().grantRuntimePermission(app.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        ReplyQueue.clear(app);
        Shared.saveToken(app, "pq1.test.9999999999.queue");
        Shared.saveLang(app, "fr");
    }

    @After
    public void close() throws Exception {
        network(true);
        ReplyQueue.clear(app);
        Notifier.clearAll(app);
        Shared.saveToken(app, null);
    }

    private void shell(String command) throws Exception {
        try (FileInputStream in = new ParcelFileDescriptor.AutoCloseInputStream(phone.getUiAutomation().executeShellCommand(command))) {
            byte[] buf = new byte[1024];
            while (in.read(buf) > 0) { /* until it has run */ }
        }
    }

    private boolean online() {
        ConnectivityManager cm = app.getSystemService(ConnectivityManager.class);
        NetworkCapabilities c = cm.getNetworkCapabilities(cm.getActiveNetwork());
        return c != null && c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    private void network(boolean on) throws Exception {
        shell("svc wifi " + (on ? "enable" : "disable"));
        shell("svc data " + (on ? "enable" : "disable"));
        assertTrue(on ? "the emulator is back online" : "the emulator is offline", soon(60_000, () -> online() == on));
    }

    private boolean soon(long ms, BooleanSupplier what) throws Exception {
        for (long t = 0; t < ms; t += 200) {
            if (what.getAsBoolean()) return true;
            Thread.sleep(200);
        }
        return what.getAsBoolean();
    }

    private static Notification.Action button(Notification n, String title) {
        for (Notification.Action a : n.actions) if (title.contentEquals(a.title)) return a;
        return null;
    }

    @Test
    public void markAsReadWaitsForTheNetwork() throws Exception {
        network(false);
        Map<String, String> d = new HashMap<>();
        d.put("type", "message");
        d.put("title", "Awa");
        d.put("body", "On se voit samedi");
        d.put("url", "/messages/" + CONVERSATION);
        d.put("tag", NOTE);
        d.put("sender_name", "Awa");
        long before = System.currentTimeMillis();
        Notifier.show(app, d);
        assertTrue("the message shows", soon(10_000, () -> Notifier.active(app, NOTE) != null));
        long seen = Notifier.newest(app, NOTE);
        assertTrue("the phone knows when it came: " + seen, seen >= before && seen <= System.currentTimeMillis());

        Notification.Action read = button(Notifier.active(app, NOTE), Shared.text(app, R.string.mark_read));
        assertNotNull("the notification has its button", read);
        read.actionIntent.send();
        assertTrue("the notification goes at once", soon(10_000, () -> Notifier.active(app, NOTE) == null));
        assertTrue("and the mark is written down", soon(10_000, () -> ReplyQueue.size(app) == 1));
        // The first try has failed by then: it must still be there.
        Thread.sleep(3000);
        assertEquals("kept while there is no connection", 1, ReplyQueue.size(app));
        assertNull("nothing comes back in the shade", Notifier.active(app, NOTE));

        network(true);
        // What the next message, or opening the app, does; the phone's own job does it too.
        ReplyQueue.resume(app);
        assertTrue("sent once the connection is back", soon(60_000, () -> ReplyQueue.size(app) == 0));
        Log.i(TAG, "mark as read without a connection: kept, then sent when it is back");
    }
}
