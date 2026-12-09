package com.politiqueci.app;

import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * Decides when the "no connection" page (mobile/www/offline.html) is shown, in place of Capacitor's
 * own rule. Capacitor shows it for every failed load of the page, and for every HTTP error too: a
 * page the site answers with "not found" or "try again later" was replaced by "no connection", and
 * its "Try again" always went back to the feed.
 *
 * Here only a page that truly could not be reached (no network, name not found, timeout, connection
 * lost) brings the offline page up, and that page is told where the member was going, so "Réessayer"
 * returns there. What the site itself answers, error pages included, is shown as it is.
 * The iPhone twin is LoadGuard in mobile/ios/App/App/MainViewController.swift.
 */
final class LoadGuard extends BridgeWebViewClient {

    private final Bridge bridge;
    private final Runnable onPageStarted;
    private final Runnable onRendererGone;

    LoadGuard(Bridge bridge, Runnable onPageStarted, Runnable onRendererGone) {
        super(bridge);
        this.bridge = bridge;
        this.onPageStarted = onPageStarted;
        this.onRendererGone = onRendererGone;
    }

    @Override
    public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
        super.onPageStarted(view, url, favicon);
        // A fresh page has not said yet whether it is the first screen: back is the app's until it does.
        onPageStarted.run();
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        // Not Capacitor's own handler (see above). It also tells "web view listeners" about the error;
        // the only one in this app (Capacitor's system bars) does not listen for errors.
        if (!request.isForMainFrame() || !outage(error)) return;
        Uri failed = request.getUrl();
        String scheme = failed == null ? null : failed.getScheme();
        // Never loop on the bundled page itself.
        if (!"https".equals(scheme) && !"http".equals(scheme)) return;
        if (failed.getHost() == null || failed.getHost().equals(bridge.getHost())) return;
        String offline = bridge.getErrorUrl();
        if (offline == null) return;
        view.loadUrl(Shared.siteLink(failed) ? offline + "?to=" + Uri.encode(Shared.pathOf(failed)) : offline);
    }

    /** True for a network failure; false for a load the page stopped itself or an address that is simply wrong. */
    static boolean outage(WebResourceError error) {
        CharSequence d = error.getDescription();
        String text = d == null ? "" : d.toString();
        // A load replaced by the next one (a second tap, a pull to refresh during a load) or blocked on purpose.
        if (text.contains("ERR_ABORTED") || text.contains("ERR_BLOCKED") || text.contains("ERR_CACHE_MISS")) return false;
        switch (error.getErrorCode()) {
            case WebViewClient.ERROR_BAD_URL:
            case WebViewClient.ERROR_UNSUPPORTED_SCHEME:
            case WebViewClient.ERROR_FILE:
            case WebViewClient.ERROR_FILE_NOT_FOUND:
            case WebViewClient.ERROR_REDIRECT_LOOP:
            case WebViewClient.ERROR_AUTHENTICATION:
            case WebViewClient.ERROR_UNSUPPORTED_AUTH_SCHEME:
            case WebViewClient.ERROR_TOO_MANY_REQUESTS:
            case WebViewClient.ERROR_UNSAFE_RESOURCE:
                return false;
            default:
                return true;
        }
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
        // The site answered: its own page (not found, maintenance) stays on screen.
    }

    /**
     * Android can end the page's process to free memory while the app is in the background (or the
     * page can crash). Without this the whole app is closed on the spot; with it the screen is
     * simply opened again.
     */
    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        super.onRenderProcessGone(view, detail);
        onRendererGone.run();
        return true;
    }
}
