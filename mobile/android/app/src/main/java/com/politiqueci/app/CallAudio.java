package com.politiqueci.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;

/**
 * The phone's sound while the app's own engine runs a call or a live (NativeCallEngine,
 * NativeLive): one session, opened when the first one starts and closed when the last one ends.
 *
 * Opening it does what Android's own dialer and WhatsApp do for a call: the phone goes into
 * "communication" mode, the app takes the sound for itself (audio focus, voice-call use), so music,
 * videos or a podcast playing in another app pause instead of playing over the call, and they
 * resume once it ends. Closing it gives everything back: the focus, the chosen output (loudspeaker,
 * Bluetooth) and the phone's previous mode.
 *
 * The output is moved only through PolitiqueShellPlugin.speaker, the same way the page's calls move
 * it (setCommunicationDevice on Android 12 and later, so a connected headset or car wins over the
 * loudspeaker instead of being skipped). On the iPhone, the voice-chat audio session does all of this.
 */
final class CallAudio {

    private static int users = 0;
    private static int savedMode = AudioManager.MODE_NORMAL;
    private static Object focusRequest;
    private static final AudioManager.OnAudioFocusChangeListener IGNORE = change -> {
        // A phone call or an alarm takes the sound for a moment: the call keeps running, as in WhatsApp.
    };

    private CallAudio() {}

    /**
     * A call or live starts. speaker: true for the loudspeaker (unless a headset is connected),
     * false for the earpiece or headset, null to leave the output to the page (callAudio).
     */
    static synchronized void begin(Context ctx, Boolean speaker) {
        AudioManager am = (AudioManager) ctx.getApplicationContext().getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        if (users++ == 0) {
            try {
                savedMode = am.getMode();
                am.setMode(AudioManager.MODE_IN_COMMUNICATION);
            } catch (Exception ignored) {
                // Some phones refuse the mode change for a moment; WebRTC still plays and records.
            }
            requestFocus(am);
        }
        if (speaker != null) PolitiqueShellPlugin.speaker(am, speaker && !PolitiqueShellPlugin.hasExternal(am));
    }

    /** The call or live ended: the phone's sound goes back to how it was. Safe to call twice. */
    static synchronized void end(Context ctx) {
        if (users == 0) return;
        if (--users > 0) return;
        AudioManager am = (AudioManager) ctx.getApplicationContext().getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        abandonFocus(am);
        PolitiqueShellPlugin.release(am);
        try {
            am.setMode(savedMode);
        } catch (Exception ignored) {
            // Mode already given back.
        }
    }

    static synchronized boolean active() {
        return users > 0;
    }

    @SuppressWarnings("deprecation")
    private static void requestFocus(AudioManager am) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                AudioFocusRequest r = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(
                        new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setOnAudioFocusChangeListener(IGNORE)
                    .build();
                am.requestAudioFocus(r);
                focusRequest = r;
            } else {
                am.requestAudioFocus(IGNORE, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
                focusRequest = IGNORE;
            }
        } catch (Exception ignored) {
            // No focus: the call still works, other apps' sound just keeps playing.
        }
    }

    @SuppressWarnings("deprecation")
    private static void abandonFocus(AudioManager am) {
        Object r = focusRequest;
        focusRequest = null;
        if (r == null) return;
        try {
            if (Build.VERSION.SDK_INT >= 26 && r instanceof AudioFocusRequest) am.abandonAudioFocusRequest((AudioFocusRequest) r);
            else am.abandonAudioFocus(IGNORE);
        } catch (Exception ignored) {
            // Already given back.
        }
    }
}
