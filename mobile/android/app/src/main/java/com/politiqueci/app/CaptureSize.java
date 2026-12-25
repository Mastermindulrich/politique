package com.politiqueci.app;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.annotation.Nullable;

/**
 * The size the camera of a native call or live is captured at, chosen for this phone and kept
 * cool, the way WhatsApp, Google Meet and Zoom size their video by device class and step it down
 * when the phone heats up.
 *
 * Most phones in Côte d'Ivoire are 2 GB class Tecno, Infinix, Itel and Samsung A models with four
 * slow cores. Asking them for 720p (or 1080p in a live, three encoded versions at once) makes the
 * encoder fall behind, the picture stutter, and the phone throttle after a few minutes. So:
 *
 * - device class: a low-RAM phone (Android Go), under 2.5 GB of memory, or four cores or fewer
 *   captures at 540p at most (a live there also sends the 720p set of versions, never 1080p);
 * - heat (Android 10+, PowerManager thermal status): moderate caps at 720p, severe at 540p,
 *   critical and above at 360p 20 fps; the size comes back when the phone cools down.
 *
 * WebRTC still adapts the encoded size to the network and the processor on top of this; this
 * class only stops the camera from producing more than the phone can carry. One per owner
 * (NativeCallEngine, NativeLive): main thread only.
 */
final class CaptureSize {

    private static final String TAG = "PolitiqueCapture";

    static final int[] P1080 = {1920, 1080, 30};
    static final int[] P720 = {1280, 720, 30};
    static final int[] P540 = {960, 540, 30};
    static final int[] P360 = {640, 360, 20};

    /** Below this much memory a phone is "2 GB class" (those report about 1.8 to 1.9 GB). */
    private static final long LOW_MEMORY_BYTES = 2_500L * 1024 * 1024;

    @Nullable private static Boolean lowEnd;

    /** True on a phone that cannot carry 720p video comfortably (read once). */
    static boolean lowEnd(Context ctx) {
        if (lowEnd != null) return lowEnd;
        boolean low = Runtime.getRuntime().availableProcessors() <= 4;
        ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) {
            if (am.isLowRamDevice()) low = true;
            ActivityManager.MemoryInfo m = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(m);
            if (m.totalMem > 0 && m.totalMem < LOW_MEMORY_BYTES) low = true;
        }
        lowEnd = low;
        return low;
    }

    /** The largest size allowed at a thermal status (PowerManager.THERMAL_STATUS_*). */
    static int[] heatCap(int status) {
        if (status >= 4) return P360; // CRITICAL, EMERGENCY, SHUTDOWN
        if (status == 3) return P540; // SEVERE
        if (status == 2) return P720; // MODERATE
        return P1080; // NONE, LIGHT
    }

    /** The smaller of two sizes (by lines, then images per second). */
    static int[] smaller(int[] a, int[] b) {
        if (a[1] != b[1]) return a[1] < b[1] ? a : b;
        return a[2] <= b[2] ? a : b;
    }

    /** The size for a wish of `lines` (720 or 1080) on this phone, before heat. */
    static int[] forPhone(Context ctx, int lines) {
        int[] want = lines >= 1080 ? P1080 : P720;
        return lowEnd(ctx) ? smaller(want, P540) : want;
    }

    private final Context ctx;
    private final String name;
    /** Called on the main thread when the size to capture at changed. */
    private final Runnable changed;
    private final Handler main = new Handler(Looper.getMainLooper());

    private int[] base = P720;
    private int heat;
    private int[] now = P720;
    @Nullable private Object listener;

    CaptureSize(Context ctx, String name, Runnable changed) {
        this.ctx = ctx.getApplicationContext();
        this.name = name;
        this.changed = changed;
    }

    /** Starts following the phone's heat for a capture of `lines` (720 or 1080). */
    void start(int lines) {
        base = forPhone(ctx, lines);
        heat = 0;
        if (Build.VERSION.SDK_INT >= 29) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                heat = pm.getCurrentThermalStatus();
                if (listener == null) {
                    PowerManager.OnThermalStatusChangedListener l = this::heatChanged;
                    try {
                        pm.addThermalStatusListener(ctx.getMainExecutor(), l);
                        listener = l;
                    } catch (RuntimeException e) {
                        Log.w(TAG, name + ": no thermal status", e);
                    }
                }
            }
        }
        now = smaller(base, heatCap(heat));
    }

    /** Stops following the heat (the capture ended). */
    void stop() {
        if (Build.VERSION.SDK_INT >= 29 && listener != null) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            try {
                if (pm != null) pm.removeThermalStatusListener((PowerManager.OnThermalStatusChangedListener) listener);
            } catch (RuntimeException ignored) {
                // already removed
            }
        }
        listener = null;
    }

    /** {width, height, images per second} to capture at now. */
    int[] now() {
        return now;
    }

    private void heatChanged(int status) {
        if (listener == null) return;
        heat = status;
        int[] next = smaller(base, heatCap(status));
        if (next == now) return;
        Log.i(TAG, name + ": thermal status " + status + " -> " + next[1] + "p" + next[2]);
        now = next;
        main.post(changed);
    }
}
