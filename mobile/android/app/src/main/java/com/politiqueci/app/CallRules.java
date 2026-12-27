package com.politiqueci.app;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What a ringing call does on this phone (CallMessagingService), and what "Decline" on its
 * notification sends to the site (CallActionReceiver). Pure Java with no
 * Android class, so app/src/test runs it on the build machine (CallRulesTest).
 */
final class CallRules {

    private static final String ID = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
    private static final Pattern CONVERSATION = Pattern.compile("^/messages/(" + ID + ")(?:[/?#].*)?$");

    enum Ring { RING, SAME_CALL, BUSY }

    private CallRules() {}

    /**
     * A call rings while the app is not on screen. `current`: the call the app is already in, or
     * null. The caller rings again every few seconds, so a late ring of the very call we are in
     * must stay silent, and must not answer "busy" to the person we are talking to.
     */
    static Ring onRing(String callId, String current, boolean onAir) {
        if (current != null) return current.equalsIgnoreCase(callId) ? Ring.SAME_CALL : Ring.BUSY;
        return onAir ? Ring.BUSY : Ring.RING;
    }

    /** The body for /api/app/decline that says "already on a call" rather than "declined". */
    static String busyBody(String callId, String url) {
        String b = declineBody(callId, url);
        return b == null ? null : b.substring(0, b.length() - 1) + ",\"busy\":true}";
    }

    /** The body for /api/app/decline, or null when the call has no conversation or an odd id. */
    static String declineBody(String callId, String url) {
        if (callId == null || url == null || !callId.matches(ID)) return null;
        Matcher m = CONVERSATION.matcher(url);
        return m.matches() ? "{\"call\":\"" + callId + "\",\"conversation\":\"" + m.group(1) + "\"}" : null;
    }
}
