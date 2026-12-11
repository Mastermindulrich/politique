package com.politiqueci.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

/**
 * Brings the site back the moment the phone's connection works again, while the "no connection"
 * page (mobile/www/offline.html) is on screen.
 *
 * That page asks the site quietly every few seconds, but it can only ask through the web view, and
 * the web view does not always notice a connection that comes back (a phone that started without
 * one, a Wi-Fi that asked to sign in, a 3G link that dropped and returned). Android itself knows:
 * when its default connection becomes usable again ("validated": it reached the internet), the
 * screen is sent back to the page the member was going to.
 *
 * Only a change counts: a connection that was already working when this started does nothing, so a
 * site that is down never makes the app reload in a loop. Needs ACCESS_NETWORK_STATE (granted at
 * install, no prompt); without it, or on any failure, the offline page's own retries stay in charge.
 */
final class Reconnect extends ConnectivityManager.NetworkCallback {

    private static final String TAG = "PolitiqueReconnect";

    private final Context context;
    private final Runnable onBack;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** Whether the phone's default connection last reached the internet. */
    private boolean working;
    private boolean listening;

    Reconnect(Context context, Runnable onBack) {
        this.context = context.getApplicationContext();
        this.onBack = onBack;
    }

    void start() {
        if (listening) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            synchronized (this) {
                // A phone started without a connection gets no callback until one appears: start from "not working".
                Network active = cm.getActiveNetwork();
                NetworkCapabilities caps = active == null ? null : cm.getNetworkCapabilities(active);
                working = caps != null && usable(caps);
            }
            // Called on a ConnectivityManager thread; the answer is handed to the main thread.
            cm.registerDefaultNetworkCallback(this);
            listening = true;
        } catch (RuntimeException e) {
            // No permission, or too many callbacks in this process: the offline page's retries remain.
            Log.w(TAG, "start: " + e);
        }
    }

    void stop() {
        if (!listening) return;
        listening = false;
        main.removeCallbacksAndMessages(null);
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) cm.unregisterNetworkCallback(this);
        } catch (RuntimeException e) {
            Log.w(TAG, "stop: " + e);
        }
    }

    @Override
    public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
        changed(usable(caps));
    }

    @Override
    public void onLost(Network network) {
        changed(false);
    }

    private static boolean usable(NetworkCapabilities caps) {
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }

    private synchronized void changed(boolean now) {
        boolean before = working;
        working = now;
        // Only "was not working, works now".
        if (now && !before) {
            // A moment for the phone's name servers and routes to settle on the new connection.
            main.removeCallbacksAndMessages(null);
            main.postDelayed(onBack, 1500);
        }
    }
}
