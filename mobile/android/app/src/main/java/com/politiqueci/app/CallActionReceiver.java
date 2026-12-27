package com.politiqueci.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Buttons of the call notifications.
 * "Decline" on a ringing call: stop ringing here and tell the site, which tells the caller at once
 * ("Call declined") and stops the member's other phones (app/api/app/decline).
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
            tellCaller(context.getApplicationContext(), CallRules.declineBody(id, intent.getStringExtra("url")));
        } else if (CallService.ACTION_HANGUP.equals(intent.getAction())) {
            // A call run by the app's own engine hangs up right here, page or no page.
            NativeCallEngine engine = NativeCallEngine.peek();
            if (engine != null && engine.active()) engine.finish("ended", true, "notification");
            // "End live": the camera stops here; the page hears "stopped" and ends the live.
            NativeLive onAir = NativeLive.peek();
            if (onAir != null && onAir.isOpen()) onAir.stop(true);
            MainActivity a = MainActivity.current();
            if (a != null) a.runOnUiThread(a::hangUp);
            CallService.stop(context);
        }
    }

    /** The caller is waiting: a few quick tries, none once the ringing would be over anyway. */
    private void tellCaller(Context ctx, String body) {
        if (body == null) return;
        final PendingResult pending = goAsync();
        // Android gives a notification's button about ten seconds: let go in time, the tries carry on.
        final AtomicBoolean finished = new AtomicBoolean();
        final Runnable letGo = () -> {
            if (finished.compareAndSet(false, true)) pending.finish();
        };
        new Handler(Looper.getMainLooper()).postDelayed(letGo, 9000);
        final long until = System.currentTimeMillis() + 20_000;
        Shared.IO.execute(() -> {
            try {
                while (ReplyRules.after(Shared.postJson(ctx, "/api/app/decline", body, 5000).code) == ReplyRules.Next.LATER && System.currentTimeMillis() < until) {
                    Thread.sleep(1000);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                letGo.run();
            }
        });
    }
}
