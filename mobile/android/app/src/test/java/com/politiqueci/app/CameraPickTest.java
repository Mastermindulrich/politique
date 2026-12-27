package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.util.function.Predicate;
import org.junit.Test;

/** "Flip camera" on phones that list more than two cameras (CameraPick). */
public class CameraPickTest {
    // Back main, front, back wide, back macro: a Samsung A or a Tecno.
    private static final String[] MANY = { "0", "1", "2", "3" };
    private static final Predicate<String> FRONT = "1"::equals;

    @Test
    public void flipGoesToTheMainCameraOfTheOtherSide() {
        assertEquals("0", CameraPick.side(MANY, FRONT, false));
        assertEquals("1", CameraPick.side(MANY, FRONT, true));
    }

    @Test
    public void aSecondFrontCameraIsNotTakenForTheOtherSide() {
        Predicate<String> two = n -> n.equals("1") || n.equals("3");
        assertEquals("1", CameraPick.side(MANY, two, true));
        assertEquals("0", CameraPick.side(MANY, two, false));
    }

    @Test
    public void aPhoneWithOneSideOnlyStaysOnIt() {
        String[] one = { "1" };
        assertNull(CameraPick.side(one, FRONT, false));
        assertEquals("1", CameraPick.any(one, FRONT, false));
        assertNull(CameraPick.any(new String[0], FRONT, true));
    }
}
