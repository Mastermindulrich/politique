package com.politiqueci.app;

import android.app.ActivityManager;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * Replaces the push plugin's Firebase service (see AndroidManifest.xml).
 *
 * - Calls ring natively, even when the app is closed (CallNotifier).
 * - Notifications arrive as data and the app draws them itself (Notifier): conversations with
 *   photo, reply and "mark as read", post photos. While the app is on screen they go to the page
 *   instead, which shows its own banner (lib/native.ts, pushNotificationReceived).
 * - Anything else goes to the plugin as before.
 */
public class CallMessagingService extends MessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        String type = data.get("type");
        if ("call".equals(type)) {
            // The app is on screen: the page rings by itself.
            if (!inForeground()) CallNotifier.ring(this, data);
            return;
        }
        if ("call_cancel".equals(type)) {
            CallNotifier.cancel(this, data.get("call_id"));
            return;
        }
        // Data only, with a title: one of ours to draw. (A message that carries Android's own
        // "notification" part was already shown by the phone when the app is in the background.)
        if (message.getNotification() == null && data.get("title") != null && !inForeground()) {
            Notifier.show(this, data);
            return;
        }
        super.onMessageReceived(message);
    }

    private static boolean inForeground() {
        ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(info);
        return info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
    }
}
