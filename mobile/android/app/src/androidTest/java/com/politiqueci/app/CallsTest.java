package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.Instrumentation;
import android.app.NotificationManager;
import android.content.Context;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.webrtc.Camera2Enumerator;
import org.webrtc.PeerConnection;

/**
 * Lives and calls started and ended in a hurry, with the real WebRTC library and camera service of
 * the phone. The only server named is an address nobody answers, so nothing leaves the phone. Run by
 * smoke/emulator-smoke.sh.
 */
@RunWith(AndroidJUnit4.class)
public class CallsTest {
    private static final String TAG = "CallsTest";
    /** As on a weak network: the phone keeps waiting for its paths, so an offer takes its full 1.5 s. */
    private static final List<PeerConnection.IceServer> NOBODY = Collections.singletonList(PeerConnection.IceServer.builder("stun:192.0.2.1:3478").createIceServer());

    private Instrumentation phone;
    private Context app;
    private NativeLive live;

    @Before
    public void open() {
        phone = InstrumentationRegistry.getInstrumentation();
        app = phone.getTargetContext();
        for (String p : new String[] { Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO }) phone.getUiAutomation().grantRuntimePermission(app.getPackageName(), p);
        phone.runOnMainSync(() -> live = NativeLive.get(app));
    }

    @After
    public void close() {
        phone.runOnMainSync(() -> live.stop(false));
    }

    private void goLive() {
        AtomicReference<String> err = new AtomicReference<>();
        phone.runOnMainSync(() -> err.set(live.openCapture(true, 720, true, "Test")));
        assertNull("the live opens", err.get());
    }

    /** Asks for an offer; every answer it gets is added to the list ("" for a failure). */
    private List<String> offer() {
        List<String> answers = Collections.synchronizedList(new ArrayList<>());
        phone.runOnMainSync(() -> ask(answers));
        return answers;
    }

    private void ask(List<String> answers) {
        live.offer(NOBODY, "host", (sdp, tracks) -> answers.add(sdp == null ? "" : sdp + "\ntracks:" + tracks.length()));
    }

    @Test
    public void endingALiveWhileItConnectsIsSafe() throws Exception {
        for (int wait : new int[] { 0, 60, 400, 1200 }) {
            goLive();
            List<String> answers = offer();
            Thread.sleep(wait);
            // The offer may be ready before the end on a quick phone: that answer stands, alone.
            List<String> before = new ArrayList<>();
            phone.runOnMainSync(() -> {
                before.addAll(answers);
                live.stop(false);
            });
            Thread.sleep(1900);
            assertEquals("answered once", 1, answers.size());
            assertEquals("ended after " + wait + " ms: one answer, a failure unless it was ready", before.isEmpty() ? Collections.singletonList("") : before, answers);
            Log.i(TAG, "ended after " + wait + " ms, offer " + (before.isEmpty() ? "still on its way" : "already there"));
        }
        Log.i(TAG, "a live ended while it connects: the page is told, the app stays open");
    }

    @Test
    public void connectingAgainDropsTheFirstTry() throws Exception {
        goLive();
        List<String> first = offer();
        Thread.sleep(100);
        // A quick phone may already have finished the first one: that answer was right then.
        List<String> before = new ArrayList<>();
        List<String> second = Collections.synchronizedList(new ArrayList<>());
        phone.runOnMainSync(() -> {
            before.addAll(first);
            ask(second);
        });
        Thread.sleep(2200);
        assertEquals("the first try is answered once, as a failure when it was cut", before.isEmpty() ? Collections.singletonList("") : before, first);
        assertEquals("the second try is answered once", 1, second.size());
        assertTrue("with both tracks: " + second.get(0), second.get(0).contains("m=video") && second.get(0).contains("m=audio") && second.get(0).endsWith("tracks:2"));
        Log.i(TAG, "a live that connects twice: one offer, with picture and sound");
    }

    @Test
    public void flipOnlyGoesToTheOtherSide() throws Exception {
        Camera2Enumerator cams = new Camera2Enumerator(app);
        String[] names = cams.getDeviceNames();
        boolean front = CameraPick.side(names, cams::isFrontFacing, true) != null;
        boolean back = CameraPick.side(names, cams::isFrontFacing, false) != null;
        goLive();
        Thread.sleep(3000);
        // With both sides, there and back; with one, it stays; with none, only the answer counts.
        for (boolean want : new boolean[] { false, true }) {
            AtomicReference<Boolean> now = new AtomicReference<>();
            phone.runOnMainSync(() -> live.flip(want, now::set));
            for (int i = 0; i < 150 && now.get() == null; i++) Thread.sleep(100);
            assertNotNull("the flip is answered", now.get());
            if (front && back) assertEquals("the side asked for", want, now.get());
            else if (front || back) assertEquals("a phone with one side stays on it", front, now.get());
            Thread.sleep(1000);
        }
        Log.i(TAG, "flip camera: " + names.length + " camera(s) " + Arrays.toString(names) + ", front " + front + ", back " + back);
    }

    @Test
    public void aCallOverAtOnceLeavesNoNotification() throws Exception {
        phone.runOnMainSync(() -> {
            CallService.start(app, "Test", false, "/messages");
            CallService.stop(app);
        });
        Thread.sleep(2000);
        assertFalse("no service left", CallService.isRunning());
        for (StatusBarNotification n : app.getSystemService(NotificationManager.class).getActiveNotifications()) {
            assertFalse("no ongoing call left in the notifications", "ongoing_call".equals(n.getNotification().getChannelId()));
        }
        Log.i(TAG, "a call over before its notification is up: nothing left behind");
    }
}
