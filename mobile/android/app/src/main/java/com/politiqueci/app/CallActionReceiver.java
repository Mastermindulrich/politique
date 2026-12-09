package com.politiqueci.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Buttons of the call notifications.
 * "Decline" on a ringing call: stop ringing; the caller hears "no answer" at the timeout.
 * "Hang up" on the ongoing call: the page ends it (app/components/call/call-provider.tsx).
 */
public class CallActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        if (CallNotifier.ACTION_DECLINE.equals(intent.getAction())) {
            String id = intent.getStringExtra("call_id");
            CallNotifier.markDone(id);
            CallNotifier.cancel(context, id);
        } else if (CallService.ACTION_HANGUP.equals(intent.getAction())) {
            MainActivity a = MainActivity.current();
            if (a != null) a.runOnUiThread(a::hangUp);
            CallService.stop(context);
        }
    }
}
