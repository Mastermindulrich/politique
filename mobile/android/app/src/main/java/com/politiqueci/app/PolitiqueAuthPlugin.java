package com.politiqueci.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * "Continue with Google / Apple" in the app (lib/oauth.ts on the site).
 *
 * Google refuses to sign people in inside an app's web view, so the page hands the sign-in address
 * to this plugin, which opens it in a Chrome Custom Tab (the phone's browser, with its Google
 * accounts). The provider sends the person back to com.politiqueci.app://auth?code=…, which
 * Android delivers to MainActivity (intent filter in AndroidManifest.xml) and so to
 * handleOnNewIntent here; the page then finishes the sign-in on the site. When Android ended the
 * app meanwhile, AuthReturn finishes it without the page.
 */
@CapacitorPlugin(name = "PolitiqueAuth")
public class PolitiqueAuthPlugin extends Plugin {

    private String pendingCallId;
    private String scheme;
    private boolean leftForBrowser;
    private final Handler main = new Handler(Looper.getMainLooper());

    @PluginMethod
    public void start(PluginCall call) {
        String url = call.getString("url");
        String sch = call.getString("scheme");
        if (url == null || !url.startsWith("https://") || sch == null || sch.isEmpty() || sch.contains(":")) {
            call.reject("invalid");
            return;
        }
        // A second tap while the first sign-in is still open replaces it.
        finish(null, "cancelled");
        scheme = sch;
        call.setKeepAlive(true);
        getBridge().saveCall(call);
        pendingCallId = call.getCallbackId();
        leftForBrowser = false;
        // Android may end the app while the browser is in front: the sign-in is written down, and the
        // cookie that goes with it is on the phone's storage before leaving (the web view waits up to 30 s).
        AuthReturn.left(getContext(), url);
        try { CookieManager.getInstance().flush(); } catch (RuntimeException ignored) {}
        try {
            new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(getActivity(), Uri.parse(url));
        } catch (ActivityNotFoundException e) {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (ActivityNotFoundException e2) {
                finish(null, "failed");
                return;
            }
        }
        leftForBrowser = true;
    }

    /** True while the page that opened the browser is there to take the answer. */
    boolean waiting() {
        return pendingCallId != null;
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data == null || scheme == null || !scheme.equals(data.getScheme()) || !"auth".equals(data.getHost())) return;
        finish(data.toString(), null);
    }

    /**
     * Back in the app without the provider's answer (the person closed the browser tab):
     * cancelled. The answer, when there is one, arrives just before this, so wait a moment.
     */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (pendingCallId == null || !leftForBrowser) return;
        final String id = pendingCallId;
        main.postDelayed(() -> {
            if (id.equals(pendingCallId)) finish(null, "cancelled");
        }, 1500);
    }

    private void finish(String url, String error) {
        if (pendingCallId == null) return;
        PluginCall call = getBridge().getSavedCall(pendingCallId);
        pendingCallId = null;
        leftForBrowser = false;
        AuthReturn.over(getContext());
        if (call == null) return;
        if (url != null) {
            JSObject out = new JSObject();
            out.put("url", url);
            call.resolve(out);
        } else {
            call.reject(error, error);
        }
        getBridge().releaseCall(call);
    }
}
