package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.Manifest;
import android.app.Instrumentation;
import android.app.NotificationManager;
import android.content.pm.ServiceInfo;
import android.content.Context;
import android.service.notification.StatusBarNotification;
import android.os.Build;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.FrameLayout;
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
        phone.runOnMainSync(() -> {
            live.stop(false);
            NativeCallEngine.get(app).finish("ended", false, "test");
        });
    }

    /** Waits until this is true on the main thread, for as long as a slow emulator needs. */
    private boolean soon(java.util.function.BooleanSupplier what) throws Exception {
        java.util.concurrent.atomic.AtomicBoolean yes = new java.util.concurrent.atomic.AtomicBoolean();
        for (int i = 0; i < 200 && !yes.get(); i++) {
            if (i > 0) Thread.sleep(100);
            phone.runOnMainSync(() -> yes.set(what.getAsBoolean()));
        }
        return yes.get();
    }

    /** The app on screen, as a member has it when a call or a live starts. */
    private void openApp() throws Exception {
        phone.getUiAutomation().executeShellCommand("am start -n " + app.getPackageName() + "/com.politiqueci.app.MainActivity").close();
        assertTrue("the app is on screen", soon(() -> MainActivity.current() != null && MainActivity.onScreen()));
    }

    private static boolean awake() {
        return (MainActivity.current().getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0;
    }

    private static boolean pageSays(Context app, boolean active, boolean video) {
        return PolitiqueShellPlugin.callState(app, MainActivity.current(), active, false, false, video, "Test", "/messages");
    }

    /** A voice call to nobody: the signalling address is this phone, where nothing answers. */
    private void voiceCall() {
        AtomicReference<String> err = new AtomicReference<>();
        phone.runOnMainSync(() -> {
            NativeCallEngine.Options o = new NativeCallEngine.Options();
            o.callId = "11111111-1111-4111-8111-111111111111";
            o.role = "callee";
            o.deviceId = "test-device";
            o.userId = "22222222-2222-4222-8222-222222222222";
            o.realtimeUrl = "ws://127.0.0.1:9/";
            o.anonKey = "test";
            o.peerName = "Test";
            o.ice = NOBODY;
            err.set(NativeCallEngine.get(app).start(o));
        });
        assertNull("the call starts", err.get());
    }

    private void shell(String command) throws Exception {
        try (java.io.InputStream in = new android.os.ParcelFileDescriptor.AutoCloseInputStream(phone.getUiAutomation().executeShellCommand(command))) {
            while (in.read() >= 0) {
                // Until the command has ended.
            }
        }
    }

    private boolean locked() {
        return app.getSystemService(android.app.KeyguardManager.class).isKeyguardLocked();
    }

    @Test
    public void aCallOnALockedPhoneStaysOnScreen() throws Exception {
        openApp();
        // An emulator has no lock screen of its own: with a code it has the real one.
        shell("locksettings set-pin 1234");
        try {
            shell("input keyevent KEYCODE_SLEEP");
            Thread.sleep(1500);
            shell("input keyevent KEYCODE_WAKEUP");
            assertTrue("this phone is locked", soon(this::locked));
            assertTrue("locked: the app is behind the lock screen", soon(() -> !MainActivity.onScreen()));
            // What Android does with the ringing notification of a locked phone (its full-screen intent).
            shell("am start -n " + app.getPackageName() + "/com.politiqueci.app.MainActivity -a " + CallNotifier.ACTION_SHOW + " --es call_id 33333333-3333-4333-8333-333333333333 --es url /messages --es caller Test");
            assertTrue("the call shows over the lock screen", soon(MainActivity::onScreen));
            Thread.sleep(700);
            // The test speaks for the page from here on.
            phone.runOnMainSync(() -> MainActivity.current().getBridge().getWebView().loadUrl("about:blank"));
            Thread.sleep(1500);
            // What every page says when it has just loaded, before the caller's next ring reaches it.
            phone.runOnMainSync(() -> pageSays(app, false, false));
            Thread.sleep(3000);
            assertTrue("still locked", locked());
            assertTrue("the call still shows once the page has loaded", MainActivity.onScreen());
            phone.runOnMainSync(() -> {
                assertTrue("and hides the conversation behind it", MainActivity.current().covered());
                PolitiqueShellPlugin.callState(app, MainActivity.current(), false, true, false, false, "Test", "/messages");
                assertFalse("the page rings: its call screen shows", MainActivity.current().covered());
            });
            Thread.sleep(1500);
            assertTrue("on the locked phone", locked() && MainActivity.onScreen());
            // Declined, given up or hung up.
            phone.runOnMainSync(() -> pageSays(app, false, false));
            assertTrue("over: the app is behind the lock screen again", soon(() -> !MainActivity.onScreen()));
            assertTrue(locked());
        } finally {
            shell("locksettings clear --old 1234");
            shell("wm dismiss-keyguard");
        }
        assertTrue("unlocked for the next test", soon(() -> !locked()));
        Log.i(TAG, "a call on a locked phone: on screen while it rings, the page behind is hidden, gone when it ends");
    }

    @Test
    public void aPageThatLoadsAgainDoesNotEndTheLive() throws Exception {
        openApp();
        goLive();
        assertTrue("on air: the notification that keeps the microphone", soon(CallService::isRunning));
        phone.runOnMainSync(() -> {
            // What every page says when it has just loaded, before it knows a live is on.
            assertTrue(pageSays(app, false, false));
            assertTrue("the live keeps its microphone", CallService.isRunning());
            assertTrue("and its sound", CallAudio.active());
            assertTrue("and goes on", live.isOpen());
            live.stop(false);
            assertFalse("over: the notification leaves", CallService.isRunning());
            assertFalse("and the sound is given back", CallAudio.active());
        });
        Log.i(TAG, "a page that loads again during a live: microphone, sound and notification stay");
    }

    @Test
    public void aCameraTurnedOnInAVoiceCallBelongsToTheCall() throws Exception {
        openApp();
        voiceCall();
        NativeCallEngine engine = NativeCallEngine.get(app);
        phone.runOnMainSync(() -> assertTrue(pageSays(app, true, false)));
        assertTrue("the call keeps the microphone", soon(CallService::isRunning));
        phone.runOnMainSync(() -> {
            assertFalse("a voice call", engine.isVideo());
            assertTrue("the screen stays on", awake());
            engine.setCamera(true, null);
            assertTrue("with a picture now", engine.isVideo());
            pageSays(app, true, true);
            if (Build.VERSION.SDK_INT >= 30) {
                int types = CallService.running.getForegroundServiceType();
                assertTrue("the camera goes on behind other apps: " + types, (types & ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA) != 0 && (types & ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) != 0);
            }
            pageSays(app, false, false);
            assertTrue("a page that loads again changes nothing", CallService.isRunning() && awake());
            // Ended by the other person while no page is there to say so.
            engine.finish("ended", false, "test");
        });
        assertTrue("the screen may sleep again", soon(() -> !awake() && !CallService.isRunning() && !CallAudio.active()));
        Log.i(TAG, "a camera turned on in a voice call: kept behind other apps; the end puts everything away without the page");
    }

    @Test
    public void aScreenThatClosesLetsGoOfTheVideo() throws Exception {
        goLive();
        phone.runOnMainSync(() -> {
            NativeCallEngine engine = NativeCallEngine.get(app);
            NativeCallEngine.Video before = engine.video;
            FrameLayout host = new FrameLayout(app);
            WebView web = new WebView(app);
            host.addView(web);
            NativeCallViews old = new NativeCallViews(host, web, engine, on -> {});
            assertNotNull("a screen built during a live gets the streamer's picture", live.localVideo());
            NativeCallViews.Slot slot = new NativeCallViews.Slot();
            slot.w = 90;
            slot.h = 160;
            old.layout(null, slot, false, 1);
            assertEquals("page, and a layer under and over it", 3, host.getChildCount());
            assertEquals("the picture has its view", 1, ((FrameLayout) host.getChildAt(0)).getChildCount());
            NativeCallViews next = new NativeCallViews(host, web, engine, on -> {});
            old.release();
            assertTrue("the next screen keeps the video", engine.video == next);
            assertEquals(3, host.getChildCount());
            next.layout(null, slot, false, 1);
            assertEquals("the next screen shows the picture", 1, ((FrameLayout) host.getChildAt(0)).getChildCount());
            next.release();
            assertNull("no screen, no video", engine.video);
            assertEquals("only the page is left", 1, host.getChildCount());
            assertTrue("the live goes on", live.isOpen());
            engine.video = before;
            web.destroy();
        });
        Log.i(TAG, "a screen that closes during a live: its video views are given back, the live goes on");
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
