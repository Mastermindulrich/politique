package com.politiqueci.app;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What "Decline" on a call notification sends to the site (CallActionReceiver). Pure Java with no
 * Android class, so app/src/test runs it on the build machine (CallRulesTest).
 */
final class CallRules {

    private static final String ID = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
    private static final Pattern CONVERSATION = Pattern.compile("^/messages/(" + ID + ")(?:[/?#].*)?$");

    private CallRules() {}

    /** The body for /api/app/decline, or null when the call has no conversation or an odd id. */
    static String declineBody(String callId, String url) {
        if (callId == null || url == null || !callId.matches(ID)) return null;
        Matcher m = CONVERSATION.matcher(url);
        return m.matches() ? "{\"call\":\"" + callId + "\",\"conversation\":\"" + m.group(1) + "\"}" : null;
    }
}
