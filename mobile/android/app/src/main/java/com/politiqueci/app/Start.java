package com.politiqueci.app;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.Process;
import android.os.StatFs;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebSettings;

import androidx.annotation.OptIn;
import androidx.webkit.HttpCache;
import androidx.webkit.PrefetchException;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebViewOutcomeReceiver;
import androidx.webkit.WebViewStartUpConfig;
import androidx.webkit.WebViewStartUpResult;
import androidx.webkit.WebViewStartupException;

import java.util.HashSet;
import java.util.Set;

/**
 * A cold start is the slowest thing this app does, and slowest on the phones most members have
 * (2 to 4 GB of memory, a 3G or 4G connection). Nothing here changes what the app shows: it only
 * makes things that had to happen anyway begin sooner, and side by side.
 *
 *  1. {@link #early}: the web view's engine starts loading while Android is still creating the
 *     screen (PolitiqueApp), with the parts that can run off the main thread doing so.
 *  2. {@link #ahead}: before Capacitor builds its bridge, the page the app is about to show is
 *     already being fetched (the idea behind Tencent's VasSonic, done here with the web view's own
 *     prefetch so the cookies, the cache and the security checks are the real ones), the
 *     connection to the database host is opened over HTTP/3, and a renderer is warmed up.
 *  3. {@link #tuned}: the web view keeps more of the site on the phone (scripts, styles and
 *     photos already seen cost no data the next time) and stops asking for favicons nobody sees.
 *
 * Every call is one the web view may not have (each is checked) and none is needed: on any
 * failure the app starts exactly as it did before. The site can turn the lot down from a
 * distance ({@link #tune}, sent after each launch): "lite" keeps the engine start and the
 * connections but fetches nothing ahead, "off" does nothing at all.
 */
final class Start {

    private static final String TAG = "PolitiqueStart";
    private static final String KEY_MODE = "start.mode";
    private static final String KEY_WARM = "start.warm";
    private static final String KEY_QUIC = "start.quic";
    /** More than this many origins would be connections opened for nothing. */
    private static final int MAX_ORIGINS = 4;
    private static final long MB = 1024L * 1024L;

    /** Milliseconds from the process being created to the first page starting to load; 0 until then. */
    private static volatile long startMs;
    private static CancellationSignal fetching;

    private Start() {}

    private static String mode(Context ctx) {
        String m = Shared.prefs(ctx).getString(KEY_MODE, "full");
        return "off".equals(m) || "lite".equals(m) ? m : "full";
    }

    /**
     * From the application's first line: start the web view's engine, but only when the process
     * was created to show the app. A notification, a widget refresh or the share sheet also create
     * the process and never show a page; they must not pay for an engine.
     */
    static void early(Context app) {
        try {
            if ("off".equals(mode(app)) || !launching()) return;
            WebViewStartUpConfig config = new WebViewStartUpConfig.Builder(Shared.IO).build();
            WebViewCompat.startUpWebView(app, config, new WebViewOutcomeReceiver<WebViewStartUpResult, WebViewStartupException>() {
                @Override
                public void onResult(WebViewStartUpResult result) {}

                @Override
                public void onError(WebViewStartupException error) {
                    Log.w(TAG, "engine start: " + error);
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "early: " + t);
        }
    }

    /** True when Android is creating this process for a screen (and not for a broadcast, a job or a service). */
    private static boolean launching() {
        ActivityManager.RunningAppProcessInfo me = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(me);
        return me.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
    }

    /**
     * Before the bridge exists: fetch the page that is about to be shown, open the connections it
     * will need. `url` is the exact address the web view will load, or null when it will not load
     * one (Android bringing the app back with its page).
     */
    @OptIn(markerClass = { Profile.ExperimentalUrlPrefetch.class, Profile.ExperimentalPreconnect.class, Profile.ExperimentalAddQuicHints.class, Profile.ExperimentalWarmUpRendererProcess.class })
    static void ahead(Context ctx, String url) {
        try {
            String mode = mode(ctx);
            if ("off".equals(mode)) return;
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return;
            Profile profile = ProfileStore.getInstance().getProfile(Profile.DEFAULT_PROFILE_NAME);
            if (profile == null) return;
            SharedPreferences prefs = Shared.prefs(ctx);

            // Hosts known to speak HTTP/3: the first connection goes straight to it.
            Set<String> quic = prefs.getStringSet(KEY_QUIC, null);
            if (quic != null && !quic.isEmpty() && WebViewFeature.isFeatureSupported(WebViewFeature.ADD_QUIC_HINTS_V1)) {
                profile.preferQuicFor(new HashSet<>(quic));
            }
            if (WebViewFeature.isFeatureSupported(WebViewFeature.PRECONNECT)) {
                profile.preconnect(Shared.SITE);
                Set<String> warm = prefs.getStringSet(KEY_WARM, null);
                if (warm != null) for (String origin : warm) profile.preconnect(origin);
            }
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WARM_UP_RENDERER_PROCESS)) profile.warmUpRendererProcess();

            // The page itself, fetched while the bridge is being built. Only for a signed-in member
            // (a visitor's first address redirects), and never against the member's Data Saver.
            if (url == null || !"full".equals(mode) || !Shared.signedIn(ctx) || savingData(ctx)) return;
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROFILE_URL_PREFETCH)) return;
            fetching = new CancellationSignal();
            profile.prefetchUrlAsync(url, fetching, Runnable::run, new WebViewOutcomeReceiver<Void, PrefetchException>() {
                @Override
                public void onResult(Void result) {}

                @Override
                public void onError(PrefetchException error) {
                    Log.i(TAG, "page ahead: " + error);
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "ahead: " + t);
        }
    }

    /** The app is going somewhere else after all: the page fetched ahead is dropped. */
    static void forget() {
        CancellationSignal signal = fetching;
        fetching = null;
        if (signal == null) return;
        try {
            signal.cancel();
        } catch (Throwable ignored) {}
    }

    private static boolean savingData(Context ctx) {
        ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
        return cm != null && cm.isActiveNetworkMetered() && cm.getRestrictBackgroundStatus() == ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED;
    }

    /** Once the web view exists: what it keeps on the phone. */
    static void tuned(Context ctx, WebSettings settings) {
        try {
            if ("off".equals(mode(ctx))) return;
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOWNLOAD_FAVICONS_ENABLED)) WebSettingsCompat.setDownloadFaviconsEnabled(settings, false);
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.HTTP_CACHE_MANAGER) || !WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) return;
            Profile profile = ProfileStore.getInstance().getProfile(Profile.DEFAULT_PROFILE_NAME);
            if (profile == null) return;
            HttpCache cache = profile.getHttpCache();
            // A twentieth of the free space, between what the web view takes by itself and 120 MB:
            // a phone short of room is left alone.
            long free = new StatFs(ctx.getCacheDir().getPath()).getAvailableBytes();
            long want = Math.min(120 * MB, free / 20);
            if (want > cache.getDefaultQuotaBytes()) cache.setQuotaBytes(want);
            else if (!cache.isUsingDefaultQuota()) cache.useDefaultQuota();
        } catch (Throwable t) {
            Log.w(TAG, "tuned: " + t);
        }
    }

    /** The first page has started loading: how long the phone took to get there. */
    static void pageStarted() {
        if (startMs == 0) startMs = Math.max(1, SystemClock.elapsedRealtime() - Process.getStartElapsedRealtime());
    }

    static long startMs() {
        return startMs;
    }

    /**
     * What the site wants for the next cold starts: `mode` ("full", "lite" or "off"), the origins
     * to connect to ahead and those that speak HTTP/3. Only https origins are kept, and few.
     */
    static void tune(Context ctx, String mode, Iterable<String> warm, Iterable<String> quic) {
        SharedPreferences.Editor e = Shared.prefs(ctx).edit();
        if ("full".equals(mode) || "lite".equals(mode) || "off".equals(mode)) e.putString(KEY_MODE, mode);
        if (warm != null) e.putStringSet(KEY_WARM, origins(warm));
        if (quic != null) e.putStringSet(KEY_QUIC, origins(quic));
        e.apply();
    }

    private static Set<String> origins(Iterable<String> urls) {
        Set<String> out = new HashSet<>();
        for (String url : urls) {
            if (out.size() >= MAX_ORIGINS || url == null) break;
            Uri u = Uri.parse(url);
            String host = u.getHost();
            if (!"https".equals(u.getScheme()) || host == null || host.isEmpty() || u.getPort() != -1) continue;
            out.add("https://" + host.toLowerCase(java.util.Locale.ROOT));
        }
        return out;
    }
}
