package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

/** What "Decline" on a ringing call tells the site (CallRules). */
public class CallRulesTest {
    private static final String CALL = "11111111-1111-4111-8111-111111111111";
    private static final String CONV = "33333333-3333-4333-8333-333333333333";

    @Test
    public void theCallAndItsConversation() {
        String want = "{\"call\":\"" + CALL + "\",\"conversation\":\"" + CONV + "\"}";
        assertEquals(want, CallRules.declineBody(CALL, "/messages/" + CONV));
        assertEquals(want, CallRules.declineBody(CALL, "/messages/" + CONV + "?x=1"));
    }

    @Test
    public void alreadyOnACall() {
        assertEquals("{\"call\":\"" + CALL + "\",\"conversation\":\"" + CONV + "\",\"busy\":true}", CallRules.busyBody(CALL, "/messages/" + CONV));
        assertNull(CallRules.busyBody(CALL, "/messages"));
        assertEquals(CallRules.Ring.RING, CallRules.onRing(CALL, null, false));
        assertEquals("on air in a live", CallRules.Ring.BUSY, CallRules.onRing(CALL, null, true));
        assertEquals("another call", CallRules.Ring.BUSY, CallRules.onRing(CALL, CONV, false));
        assertEquals("a late ring of the call we are in", CallRules.Ring.SAME_CALL, CallRules.onRing(CALL, CALL.toUpperCase(), false));
    }

    @Test
    public void nothingWithoutAConversationOrWithAnOddId() {
        assertNull(CallRules.declineBody(CALL, "/messages"));
        assertNull(CallRules.declineBody(CALL, null));
        assertNull(CallRules.declineBody(null, "/messages/" + CONV));
        assertNull(CallRules.declineBody("a\",\"b", "/messages/" + CONV));
        assertNull(CallRules.declineBody(CALL, "/messages/" + CONV + "\""));
        assertNull(CallRules.declineBody(CALL, "https://example.org/messages/" + CONV));
    }
}
