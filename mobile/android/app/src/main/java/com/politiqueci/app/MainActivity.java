package com.politiqueci.app;

import android.app.KeyguardManager;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PolitiqueAuthPlugin.class);
        super.onCreate(savedInstanceState);
        handleCall(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleCall(intent);
    }

    /** Opened from an incoming-call notification: show over the lock screen and open the call. */
    private void handleCall(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        boolean answer = CallNotifier.ACTION_ANSWER.equals(action);
        if (!answer && !CallNotifier.ACTION_SHOW.equals(action)) return;
        String callId = intent.getStringExtra("call_id");
        String url = intent.getStringExtra("url");
        if (callId == null) return;

        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        if (answer && Build.VERSION.SDK_INT >= 26) {
            KeyguardManager km = getSystemService(KeyguardManager.class);
            if (km != null) km.requestDismissKeyguard(this, null);
        }
        // The site rings (or picks up) by itself from here; stop the native ringtone.
        if (answer) CallNotifier.markDone(callId);
        CallNotifier.cancel(this, callId);

        String target = CallNotifier.target(getBridge().getServerUrl(), url, callId, answer);
        getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(target));
        setIntent(new Intent(Intent.ACTION_MAIN));
    }
}
