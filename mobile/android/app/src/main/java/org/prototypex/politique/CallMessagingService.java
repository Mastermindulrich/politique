package org.prototypex.politique;

import android.app.ActivityManager;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * Replaces the push plugin's Firebase service (see AndroidManifest.xml) so incoming calls ring
 * natively even when the app is closed. Every other message goes to the plugin as before.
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
        super.onMessageReceived(message);
    }

    private static boolean inForeground() {
        ActivityManager.RunningAppProcessInfo info = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(info);
        return info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
    }
}
