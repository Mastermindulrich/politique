package com.politiqueci.app;

import android.net.Uri;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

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

    /**
     * The end of a sign-in on a phone whose web view was never updated (Android 11's own, for one).
     *
     * There Capacitor fetches each page itself, to put its bridge in it, and follows the site's
     * redirects on the way: the web view showed the page after the sign-in under the address of the
     * sign-in, one-time code included. Loading that screen again sent the spent code, and the site
     * answered "sign-in failed" to a member who was signed in. For /auth/ the redirect is given to
     * the web view instead, as a browser would see it.
     */
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        WebResourceResponse r = endOfSignIn(request);
        return r != null ? r : super.shouldInterceptRequest(view, request);
    }

    /**
     * The same for what the site's service worker asks for: on those web views it may not see that it
     * runs in the app (public/sw.js, IN_APP), and then it fetches every page opened, these included.
     */
    void guardServiceWorker() {
        if (!followsRedirectsItself()) return;
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                WebResourceResponse r = endOfSignIn(request);
                return r != null ? r : bridge.getLocalServer().shouldInterceptRequest(request);
            }
        });
    }

    private static WebResourceResponse endOfSignIn(WebResourceRequest request) {
        Uri url = request.getUrl();
        if (!"GET".equals(request.getMethod()) || !Shared.siteLink(url) || url.getPath() == null || !url.getPath().startsWith("/auth/") || !followsRedirectsItself()) return null;
        try {
            String to = redirect(url.toString(), request.getRequestHeaders());
            Log.i("LoadGuard", "end of a sign-in: " + (to == null ? "no redirect" : "redirect handed to the web view"));
            return to == null ? null : new WebResourceResponse("text/html", "utf-8", new ByteArrayInputStream(goTo(to).getBytes(StandardCharsets.UTF_8)));
        } catch (IOException e) {
            // No network: Capacitor's own attempt fails too, and brings the offline page.
            Log.i("LoadGuard", "end of a sign-in: " + e.getClass().getSimpleName());
            return null;
        }
    }

    /** True when Capacitor fetches the pages itself (its rule: no document-start scripts). */
    static boolean followsRedirectsItself() {
        return !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
    }

    /** Where the site sends this address, its cookies kept; null when it answers with a page. */
    private static String redirect(String url, Map<String, String> headers) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(30_000);
            c.setReadTimeout(30_000);
            for (Map.Entry<String, String> h : headers.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
            CookieManager jar = CookieManager.getInstance();
            String cookies = jar.getCookie(url);
            if (cookies != null) c.setRequestProperty("Cookie", cookies);
            int status = c.getResponseCode();
            for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
                if ("Set-Cookie".equalsIgnoreCase(h.getKey())) for (String cookie : h.getValue()) jar.setCookie(url, cookie);
            }
            jar.flush();
            String to = c.getHeaderField("Location");
            if (status < 300 || status > 399 || to == null) return null;
            String full = new URL(new URL(url), to).toString();
            return Shared.siteLink(Uri.parse(full)) ? full : null;
        } finally {
            c.disconnect();
        }
    }

    /** A page that only goes on, and leaves no trace in "back". JSONObject.quote also escapes "</". */
    static String goTo(String url) {
        return "<!doctype html><meta name=\"color-scheme\" content=\"light dark\"><script>location.replace(" + JSONObject.quote(url) + ")</script>";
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
