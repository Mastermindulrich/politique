package org.prototypex.politique;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** "Decline" on the incoming-call notification: stop ringing. The caller hears "no answer" at the timeout. */
public class CallActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent != null && CallNotifier.ACTION_DECLINE.equals(intent.getAction())) {
            String id = intent.getStringExtra("call_id");
            CallNotifier.markDone(id);
            CallNotifier.cancel(context, id);
        }
    }
}
