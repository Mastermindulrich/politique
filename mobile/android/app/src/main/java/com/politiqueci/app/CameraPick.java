package com.politiqueci.app;

import androidx.annotation.Nullable;
import java.util.function.Predicate;

/**
 * Which camera a call or a live films with. Many phones list more than two (Samsung A, Tecno and
 * Infinix add a wide, a macro or a depth camera), and WebRTC's own "switch camera" simply takes the
 * next in the list: from the front it could land on the macro camera, then on the back, before the
 * front again. "Flip" means the other side: Android lists the main camera of each side first.
 * Pure Java with no Android class, so app/src/test runs it on the build machine (CameraPickTest).
 */
final class CameraPick {

    private CameraPick() {}

    /** The main camera of the side asked for, or null when the phone has none there. */
    @Nullable
    static String side(String[] names, Predicate<String> isFront, boolean front) {
        for (String name : names) {
            if (isFront.test(name) == front) return name;
        }
        return null;
    }

    /** The same, or whatever camera the phone has. Null without any camera. */
    @Nullable
    static String any(String[] names, Predicate<String> isFront, boolean front) {
        String name = side(names, isFront, front);
        return name != null || names.length == 0 ? name : names[0];
    }
}
