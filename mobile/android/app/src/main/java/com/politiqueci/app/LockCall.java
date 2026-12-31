package com.politiqueci.app;

/**
 * The call that shows over the lock screen (MainActivity): when the app may show there, and when it
 * must go back behind it. Pure Java with no Android class, so app/src/test runs it on the build
 * machine (LockCallTest).
 *
 * A page that has just loaded says "no call": it has not heard the caller ring yet. Taken at its word,
 * that "no" put the call away behind the lock screen a second after it had appeared.
 */
final class LockCall {

    /** The page loads, then hears the caller, who rings every 4 s: past this there is no call to show. */
    static final long WAIT_MS = 20_000;

    enum Then { NOTHING, SHOW, END }

    private String id;
    private boolean heard;

    /** `heard`: the page (or the app's own engine) is known to be in this call already. */
    void begin(String callId, boolean heard) {
        id = callId;
        this.heard = heard;
    }

    boolean on() {
        return id != null;
    }

    /** What the page says of its call. */
    Then page(boolean active, boolean ringing) {
        if (id == null) return Then.NOTHING;
        if (active || ringing) {
            heard = true;
            return Then.SHOW;
        }
        return heard ? Then.END : Then.NOTHING;
    }

    /** WAIT_MS went by. True when the page never took the call up. */
    boolean waited() {
        return id != null && !heard;
    }

    /** The server says this call is over. A page that is in it ends it by itself. */
    boolean over(String callId) {
        return id != null && !heard && id.equals(callId);
    }

    void end() {
        id = null;
        heard = false;
    }
}
