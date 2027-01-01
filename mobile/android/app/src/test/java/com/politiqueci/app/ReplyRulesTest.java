package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** What happens to a reply typed in a notification, answer by answer (ReplyRules, ReplyQueue). */
public class ReplyRulesTest {

    @Test
    public void sentOnlyWhenTheSiteSaysSo() {
        assertEquals(ReplyRules.Next.SENT, ReplyRules.after(200));
        assertEquals(ReplyRules.Next.SENT, ReplyRules.after(204));
    }

    @Test
    public void aWeakNetworkOrABusySiteNeverLosesTheReply() {
        for (int code : new int[] { 0, 302, 408, 429, 500, 502, 503, 504 }) assertEquals("code " + code, ReplyRules.Next.LATER, ReplyRules.after(code));
    }

    @Test
    public void aRefusalIsNotAskedAgain() {
        for (int code : new int[] { 400, 401, 403, 404 }) assertEquals("code " + code, ReplyRules.Next.REFUSED, ReplyRules.after(code));
    }

    @Test
    public void aShareAlreadyPostedOrThatThePhoneCouldNotKeepIsNotAskedAgain() {
        assertEquals(ReplyRules.Next.REFUSED, ReplyRules.afterShare(409));
        assertEquals(ReplyRules.Next.REFUSED, ReplyRules.afterShare(-1));
        assertEquals(ReplyRules.Next.SENT, ReplyRules.afterShare(200));
        for (int code : new int[] { 0, 429, 503 }) assertEquals("code " + code, ReplyRules.Next.LATER, ReplyRules.afterShare(code));
    }

    @Test
    public void aDayLaterItIsTooOld() {
        long typed = 1_800_000_000_000L;
        assertFalse(ReplyRules.tooOld(typed, typed + 23 * 3_600_000L));
        assertTrue(ReplyRules.tooOld(typed, typed + 25 * 3_600_000L));
        // The phone's clock was set back meanwhile.
        assertFalse(ReplyRules.tooOld(typed, typed - 3_600_000L));
    }

    @Test
    public void markAsReadSaysHowFarTheMemberHadSeen() {
        long seen = 1_800_000_000_000L;
        assertEquals("{\"conversation\":\"c\",\"ago\":3600000}", ReplyRules.readBody("c", seen, seen + 3_600_000L));
        // The phone's clock was set back meanwhile: now, never a time to come.
        assertEquals("{\"conversation\":\"c\",\"ago\":0}", ReplyRules.readBody("c", seen, seen - 5));
        // The notification could not be read back.
        assertEquals("{\"conversation\":\"c\"}", ReplyRules.readBody("c", 0, seen));
    }

    @Test
    public void theAccountIsReadFromTheTokenWhateverItsExpiry() {
        String uid = "11111111-1111-4111-8111-111111111111";
        assertEquals(uid, ReplyRules.account("pq1." + uid + ".1800000000.abc"));
        assertEquals(uid, ReplyRules.account("pq1." + uid + ".1900000000.def"));
        assertEquals("", ReplyRules.account(null));
        assertEquals("", ReplyRules.account(""));
        assertEquals("", ReplyRules.account("pq2.a.b.c"));
        assertEquals("", ReplyRules.account("pq1.a.b"));
    }
}
