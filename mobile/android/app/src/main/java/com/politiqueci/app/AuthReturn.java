package com.politiqueci.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import java.util.regex.Pattern;

/**
 * The way back from "Continue with Google / Apple" when the page that asked is no longer there.
 *
 * The sign-in happens in the phone's browser. On a 2 GB phone Android often ends the app (or only
 * its web view) to give that browser room: the answer then came back to a freshly started app that
 * was not waiting for anything, and the member landed on the welcome screen, still signed out, with
 * no explanation. Android's rule for this (and what Google's AppAuth library does) is to write down
 * that a sign-in is under way before leaving, and to finish it from there.
 *
 * The site finishes it on /auth/confirm, as on the website: the secret that goes with the one-time
 * code is a cookie of the web view, so an answer nobody asked for, or one made for another phone,
 * signs nobody in.
 */
final class AuthReturn {

    private static final String KEY_AT = "auth.left-at";
    private static final String KEY_PROVIDER = "auth.provider";
    /** Time for a password, a code by text message, a slow network. */
    static final long WAIT_MS = 15 * 60_000L;
    /** What the site reads of the answer, in this order; anything else stays out. */
    private static final String[] KEPT = { "next", "code", "error", "error_code", "error_description" };
    private static final Pattern PLAIN = Pattern.compile("[A-Za-z0-9%._~+/:,!*()-]*");

    private AuthReturn() {}

    /** Called just before the browser opens. Written at once: the app may be ended right after. */
    static void left(Context ctx, String startUrl) {
        Shared.prefs(ctx).edit().putLong(KEY_AT, System.currentTimeMillis()).putString(KEY_PROVIDER, provider(startUrl)).commit();
    }

    /** The page got its answer, or the member closed the browser. */
    static void over(Context ctx) {
        Shared.prefs(ctx).edit().remove(KEY_AT).remove(KEY_PROVIDER).apply();
    }

    static boolean is(Uri data) {
        return data != null && "com.politiqueci.app".equals(data.getScheme()) && "auth".equals(data.getHost());
    }

    /** The page that finishes the sign-in under way, once; null when none is. */
    static String path(Context ctx, Uri data) {
        if (!is(data)) return null;
        SharedPreferences p = Shared.prefs(ctx);
        long at = p.getLong(KEY_AT, 0);
        String provider = p.getString(KEY_PROVIDER, "google");
        over(ctx);
        return waiting(at, System.currentTimeMillis()) ? confirmPath(data.toString(), provider) : null;
    }

    static boolean waiting(long leftAt, long now) {
        return leftAt > 0 && Math.abs(now - leftAt) < WAIT_MS;
    }

    /** lib/oauth.ts opens Apple's own page, Google's, or the site's /auth/start?to=...provider=... */
    static String provider(String startUrl) {
        return startUrl != null && (startUrl.startsWith("https://appleid.apple.com/") || startUrl.matches(".*provider(=|%3D)apple.*")) ? "apple" : "google";
    }

    /** com.politiqueci.app://auth?mode=signin&next=...&code=... to the same page lib/oauth.ts goes to. */
    static String confirmPath(String back, String provider) {
        StringBuilder out = new StringBuilder("/auth/confirm?via=").append("link".equals(value(back, "mode")) ? "link" : "oauth").append("&p=").append(provider);
        for (String name : KEPT) {
            String v = value(back, name);
            if (v != null && PLAIN.matcher(v).matches()) out.append('&').append(name).append('=').append(v);
        }
        return out.toString();
    }

    /** A value as it is written in the address (query first, then what follows #), or null. */
    private static String value(String url, String name) {
        int q = url.indexOf('?');
        int h = url.indexOf('#');
        String query = q < 0 || (h >= 0 && q > h) ? "" : url.substring(q + 1, h < 0 ? url.length() : h);
        String hash = h < 0 ? "" : url.substring(h + 1);
        for (String part : (query + "&" + hash).split("&")) {
            if (part.startsWith(name + "=")) return part.substring(name.length() + 1);
        }
        return null;
    }
}
