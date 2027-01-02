package com.politiqueci.app;

import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.Nullable;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.webrtc.CameraVideoCapturer;

/**
 * Brings the camera of a native call or live back by itself, the way WebRTC's own iPhone capturer
 * (RTCCameraVideoCapturer) and WhatsApp do.
 *
 * WebRTC's Android Camera2 capturer gives up for good when the camera is taken away (another app
 * opens it, a phone call, the camera privacy switch, a driver that stops sending pictures on some
 * MediaTek phones): the other side then sees the last picture frozen until the call ends. This
 * watch hears those events, restarts the capture on the main thread, and keeps trying (1, 2, 4, 8,
 * then every 10 s) while the call or live still wants the camera; the first new picture ends it.
 * Coming back to the app tries again at once (MainActivity.onResume), since that is when another
 * app usually hands the camera back.
 *
 * One watch per owner (NativeCallEngine, NativeLive), made once: main thread only.
 */
final class CameraWatch implements CameraVideoCapturer.CameraEventsHandler {

    private static final String TAG = "PolitiqueCamera";
    private static final long MAX_WAIT_MS = 10_000;
    private static final List<CameraWatch> all = new ArrayList<>();

    private final Handler main = new Handler(Looper.getMainLooper());
    private final String name;
    private final BooleanSupplier wanted;
    private final Runnable restart;

    private boolean broken;
    private int tries;
    private int restarts;
    private final Runnable changed;
    @Nullable private Runnable pending;

    /**
     * @param wanted true while the owner still sends this camera (read on the main thread)
     * @param restart stops and starts the owner's capture again (called on the main thread)
     */
    CameraWatch(String name, BooleanSupplier wanted, Runnable restart) {
        this(name, wanted, restart, () -> {});
    }

    /** @param changed the camera went down, or came back: the other side is told (main thread) */
    CameraWatch(String name, BooleanSupplier wanted, Runnable restart, Runnable changed) {
        this.changed = changed;
        this.name = name;
        this.wanted = wanted;
        this.restart = restart;
        synchronized (all) {
            all.add(this);
        }
    }

    /** True while the camera gives nothing although it is wanted. */
    boolean down() {
        return broken;
    }

    /** For the call's record (lib/call-trace.ts). */
    int restarts() {
        return restarts;
    }

    /** A new call: its record counts its own restarts. */
    void begin() {
        reset();
        restarts = 0;
    }

    /** The other side says it gets no picture: a camera known to be lost is tried again now. */
    boolean retryNow() {
        if (!broken) return false;
        nudge();
        return true;
    }

    /** A fresh capture: nothing to bring back. */
    void reset() {
        broken = false;
        tries = 0;
        if (pending != null) main.removeCallbacks(pending);
        pending = null;
    }

    /** The app is on screen again: a lost camera is tried again now, not at the next step. */
    static void resumeAll() {
        List<CameraWatch> copy;
        synchronized (all) {
            copy = new ArrayList<>(all);
        }
        for (CameraWatch w : copy) w.main.post(w::nudge);
    }

    private void nudge() {
        if (!broken) return;
        if (!wanted.getAsBoolean()) {
            reset();
            return;
        }
        if (pending != null) main.removeCallbacks(pending);
        pending = null;
        tries = 0;
        attempt();
    }

    /** The camera stopped: try again later, while it is still wanted. */
    private void lost(String why) {
        if (!wanted.getAsBoolean()) return;
        if (!broken) Log.w(TAG, name + " camera lost: " + why);
        boolean news = !broken;
        broken = true;
        if (news) changed.run();
        schedule();
    }

    private void schedule() {
        if (pending != null) return;
        long wait = Math.min(MAX_WAIT_MS, 1000L << Math.min(tries, 4));
        tries++;
        pending = () -> {
            pending = null;
            attempt();
        };
        main.postDelayed(pending, wait);
    }

    private void attempt() {
        if (!broken) return;
        if (!wanted.getAsBoolean()) {
            reset();
            return;
        }
        try {
            restarts++;
            restart.run();
        } catch (RuntimeException e) {
            Log.w(TAG, name + " camera restart failed", e);
        }
        // Not every failure comes back as an event: check again later; the first picture cancels it.
        schedule();
    }

    // CameraEventsHandler: called on the camera's own thread.

    @Override
    public void onCameraError(String error) {
        main.post(() -> lost("error " + error));
    }

    @Override
    public void onCameraDisconnected() {
        main.post(() -> lost("disconnected"));
    }

    @Override
    public void onCameraFreezed(String error) {
        main.post(() -> lost("frozen " + error));
    }

    @Override
    public void onFirstFrameAvailable() {
        main.post(() -> {
            boolean news = broken;
            if (news) Log.i(TAG, name + " camera back");
            reset();
            if (news) changed.run();
        });
    }

    @Override
    public void onCameraOpening(String cameraName) {}

    @Override
    public void onCameraClosed() {}
}
