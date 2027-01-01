package com.politiqueci.app;

/**
 * What a reply typed in a notification becomes after one try (ReplyQueue.java). Pure Java with no
 * Android class, so app/src/test runs it on the build machine (ReplyRulesTest).
 */
final class ReplyRules {

    enum Next { SENT, REFUSED, LATER }

    /** A reply older than this is not sent any more: the conversation has moved on, the member is told instead. */
    static final long KEEP_MS = 24 * 60 * 60 * 1000L;

    private ReplyRules() {}

    /**
     * 0 is no answer (no connection, a timeout). The site's own refusals (not a member any more,
     * blocked, signed out, unreadable) will not change by asking again; everything else will.
     */
    static Next after(int code) {
        if (code >= 200 && code < 300) return Next.SENT;
        if (code == 400 || code == 401 || code == 403 || code == 404 || code == 413 || code == 422) return Next.REFUSED;
        return Next.LATER;
    }

    /** The same for what the share sheet sends: "you just posted this" (409) will not change either. */
    static Next afterShare(int code) {
        return code == 409 || code < 0 ? Next.REFUSED : after(code);
    }

    static boolean tooOld(long typedAt, long now) {
        return now - typedAt > KEEP_MS;
    }

    /**
     * "Mark as read" up to the message that reached this phone at `seen`. Said as a length of time, so
     * the phone's clock need not agree with the site's. 0: not known, the site reads up to now.
     */
    static String readBody(String conversation, long seen, long now) {
        return "{\"conversation\":\"" + conversation + "\"" + (seen > 0 ? ",\"ago\":" + Math.max(0, now - seen) : "") + "}";
    }

    /** The account a device token stands for ("pq1.<user id>.<expiry>.<signature>"), or "". */
    static String account(String token) {
        if (token == null) return "";
        String[] parts = token.split("\\.");
        return parts.length == 4 && "pq1".equals(parts[0]) ? parts[1] : "";
    }
}
