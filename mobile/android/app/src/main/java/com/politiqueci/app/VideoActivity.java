package com.politiqueci.app;

import android.app.PictureInPictureParams;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Pair;
import android.util.Rational;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.lifecycle.Lifecycle;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;
import androidx.media3.ui.PlayerView;

/**
 * A video from a post, full screen in Android's own player (Media3, PolitiqueMediaPlugin.playVideo):
 * hardware decoding, the system's controls, and a floating window (picture in picture) when the
 * member leaves while it plays, as YouTube and WhatsApp do. Like them it takes the phone's audio
 * focus (other apps' music pauses, a ringing call pauses the video), pauses when headphones are
 * unplugged, and only offers the floating window while the video actually plays.
 *
 * A media session tells Android what is playing: the floating window then carries play/pause
 * (and skip) buttons drawn by the system, and a headset or car button pauses and resumes the
 * video, as in YouTube. Without it the floating window had no controls at all.
 *
 * As in those apps too: the phone does not go to sleep while a video plays, the phone's own bars
 * come and go with the controls (which stay clear of them and of the camera hole), and a video cut
 * by the network says so and goes on by itself, where it was, once the connection is back.
 */
public class VideoActivity extends AppCompatActivity {
    private ExoPlayer player;
    private MediaSession session;
    private PlayerView view;
    private Rational ratio = new Rational(16, 9);
    private Reconnect reconnect;

    @OptIn(markerClass = UnstableApi.class)
    @Override
    protected void onCreate(Bundle state) {
        // Light icons on black, whatever the phone's theme.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));
        super.onCreate(state);
        String url = getIntent().getStringExtra("url");
        if (url == null || !url.startsWith("https://")) {
            finish();
            return;
        }
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        view = new PlayerView(this);
        view.setShowNextButton(false);
        view.setShowPreviousButton(false);
        view.setFullscreenButtonState(true);
        view.setFullscreenButtonClickListener((full) -> finish());
        view.setErrorMessageProvider(e -> Pair.create(0, Shared.text(this, network(e) ? R.string.video_offline : R.string.video_failed)));
        // Media3 gives its message one line of 32 dp: a sentence wraps on a narrow phone or in large text.
        View message = view.findViewById(androidx.media3.ui.R.id.exo_error_message);
        if (message != null) message.getLayoutParams().height = ViewGroup.LayoutParams.WRAP_CONTENT;
        root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        bars();

        player = new ExoPlayer.Builder(this)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(), true)
                .setHandleAudioBecomingNoisy(true)
                .build();
        view.setPlayer(player);
        try {
            // A unique id: two sessions with the same id in one process throw.
            session = new MediaSession.Builder(this, player).setId("video-" + System.nanoTime()).build();
        } catch (RuntimeException e) {
            session = null; // the video still plays, only the floating window's buttons are missing
        }
        player.setMediaItem(MediaItem.fromUri(url));
        // Built again by Android (a setting changed, the app was put away): where it was, not the start.
        long start = state != null ? state.getLong("at", 0) : getIntent().getLongExtra("time", 0);
        if (start > 0) player.seekTo(start);
        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean playing) {
                // Android 12+ decides from these params alone whether leaving the app opens the
                // floating window: on while the video plays, off once paused or finished.
                pipParams();
            }

            @Override
            public void onEvents(@NonNull Player p, @NonNull Player.Events events) {
                // Nobody touches the phone during a video: without this its screen went dark after 30 s.
                int s = p.getPlaybackState();
                view.setKeepScreenOn(p.getPlayWhenReady() && (s == Player.STATE_READY || s == Player.STATE_BUFFERING));
            }

            @Override
            public void onVideoSizeChanged(VideoSize size) {
                if (size.width > 0 && size.height > 0) {
                    // Android refuses ratios beyond 2.39:1.
                    float r = Math.max(1 / 2.39f, Math.min(2.39f, size.width / (float) size.height));
                    ratio = new Rational(Math.round(r * 1000), 1000);
                    pipParams();
                }
            }
        });
        player.prepare();
        if (state == null || state.getBoolean("playing", true)) player.play();
        pipParams();
        reconnect = new Reconnect(this, this::networkBack);
    }

    /** The phone's bars show with the controls and leave with them; the controls keep clear of them. */
    @OptIn(markerClass = UnstableApi.class)
    private void bars() {
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), view);
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) shown -> {
            if (shown == View.VISIBLE) bars.show(WindowInsetsCompat.Type.systemBars());
            else bars.hide(WindowInsetsCompat.Type.systemBars());
        });
        View controls = view.findViewById(androidx.media3.ui.R.id.exo_controller);
        ViewCompat.setOnApplyWindowInsetsListener(view, (v, insets) -> {
            // The same room whether the bars show or not: the controls never jump.
            Insets bar = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars());
            Insets hole = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
            Insets room = Insets.max(bar, hole);
            if (controls != null) controls.setPadding(room.left, room.top, room.right, room.bottom);
            return insets;
        });
    }

    private static boolean network(PlaybackException e) {
        return e.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
            || e.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT;
    }

    /** The phone reaches the internet again: a video the network had stopped goes on where it was. */
    private void networkBack() {
        if (player == null || player.getPlayerError() == null || !network(player.getPlayerError())) return;
        player.prepare();
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle out) {
        super.onSaveInstanceState(out);
        if (player == null) return;
        out.putLong("at", player.getCurrentPosition());
        out.putBoolean("playing", player.getPlayWhenReady());
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (reconnect != null) reconnect.start();
    }

    private void pipParams() {
        if (Build.VERSION.SDK_INT < 26) return;
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(ratio);
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(player != null && player.isPlaying()).setSeamlessResizeEnabled(true);
        try { setPictureInPictureParams(b.build()); } catch (Exception ignored) {}
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT >= 26 && Build.VERSION.SDK_INT < 31 && player != null && player.isPlaying()) {
            try { enterPictureInPictureMode(new PictureInPictureParams.Builder().setAspectRatio(ratio).build()); } catch (Exception ignored) {}
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean pip, Configuration config) {
        super.onPictureInPictureModeChanged(pip, config);
        if (view != null) view.setUseController(!pip);
        // Window closed with its X (the activity is no longer started): the video is done, as in
        // Android's own picture-in-picture guide, instead of lingering in the recent apps.
        if (!pip && !getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) finish();
    }

    @Override
    protected void onStop() {
        if (reconnect != null) reconnect.stop();
        super.onStop();
        // Closed from the floating window, or left without it: stop the sound.
        if (player != null && !(Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode())) player.pause();
    }

    @Override
    protected void onDestroy() {
        if (session != null) session.release();
        session = null;
        if (player != null) player.release();
        player = null;
        super.onDestroy();
    }
}
