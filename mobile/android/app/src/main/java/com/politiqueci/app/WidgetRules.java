package com.politiqueci.app;

import java.util.Locale;

/**
 * What a widget may still say when the phone has had no connection for a while, and how many lines
 * fit in it. A member's phone can be days without data: the pharmacy of last week is then closed,
 * and "expires in 23 days" is no longer 23. Pure Java with no Android class, so app/src/test runs
 * it on the build machine (WidgetRulesTest).
 */
final class WidgetRules {

    private static final long DAY = 24 * 60 * 60 * 1000L;
    /** Older than this, a widget says how old its news is. The phone refreshes it every half hour when it can. */
    static final long OLD = 6 * 60 * 60 * 1000L;

    private WidgetRules() {}

    /** Today in Côte d'Ivoire (UTC all year), as the site counts days: "2026-12-26". */
    static String today(long now) {
        long[] d = civil(Math.floorDiv(now, DAY));
        return String.format(Locale.US, "%04d-%02d-%02d", d[0], d[1], d[2]);
    }

    /** A list in force until this day (included) still holds. An unreadable day is kept: the site chose to send it. */
    static boolean inForce(String until, long now) {
        return until == null || until.length() < 10 || until.substring(0, 10).compareTo(today(now)) >= 0;
    }

    /** An alert whose end (milliseconds, 0 = no end announced) has not come. */
    static boolean running(long endsAt, long now) {
        return endsAt <= 0 || endsAt > now;
    }

    /** The days left now, from the days left when the site answered. */
    static int daysLeft(int days, long answeredAt, long now) {
        if (answeredAt <= 0 || now <= answeredAt) return days;
        return days - (int) (Math.floorDiv(now, DAY) - Math.floorDiv(answeredAt, DAY));
    }

    static boolean old(long answeredAt, long now) {
        return answeredAt > 0 && now - answeredAt > OLD;
    }

    /**
     * How many of up to `max` lines fit: `height` is the widget's, `taken` what the rest needs, `line`
     * one line, all in dp at the normal text size; `scale` is the phone's text size (1.3 = 130 %).
     */
    static int lines(int height, float taken, float line, float scale, int max) {
        return Math.max(0, Math.min(max, (int) Math.floor((height - taken) / (line * scale))));
    }

    /** Year, month, day of a day number since 1970 (java.time needs Android 8). */
    private static long[] civil(long day) {
        long z = day + 719468;
        long era = Math.floorDiv(z, 146097);
        long doe = z - era * 146097;
        long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        long mp = (5 * doy + 2) / 153;
        long m = mp < 10 ? mp + 3 : mp - 9;
        return new long[] { yoe + era * 400 + (m <= 2 ? 1 : 0), m, doy - (153 * mp + 2) / 5 + 1 };
    }
}
