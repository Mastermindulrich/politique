package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Run on the build machine: a call over the lock screen, from the first ring to the end. */
public class LockCallTest {
    private final LockCall lock = new LockCall();

    @Test
    public void aPageThatJustLoadedDoesNotPutTheCallAway() {
        lock.begin("a", false);
        assertEquals(LockCall.Then.NOTHING, lock.page(false, false));
        assertTrue(lock.on());
        assertEquals("the caller is heard", LockCall.Then.SHOW, lock.page(false, true));
        assertEquals("picked up", LockCall.Then.SHOW, lock.page(true, false));
        assertFalse(lock.waited());
        assertEquals("hung up", LockCall.Then.END, lock.page(false, false));
    }

    @Test
    public void aCallNobodyTakesUpGivesTheLockScreenBack() {
        lock.begin("a", false);
        assertTrue(lock.waited());
        assertFalse("another call", lock.over("b"));
        assertTrue("given up by the caller", lock.over("a"));
        lock.end();
        assertFalse(lock.on());
        assertFalse(lock.waited());
        assertEquals("no call over the lock screen: nothing to do", LockCall.Then.NOTHING, lock.page(false, false));
    }

    @Test
    public void theServerDoesNotEndACallThePageIsIn() {
        lock.begin("a", false);
        lock.page(false, true);
        assertFalse(lock.over("a"));
        lock.begin("b", true);
        assertEquals("a call still on after the screen was built again", LockCall.Then.END, lock.page(false, false));
    }
}
