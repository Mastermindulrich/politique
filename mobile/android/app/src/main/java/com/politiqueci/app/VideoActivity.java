package com.politiqueci.app;

import android.app.PictureInPictureParams;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.lifecycle.Lifecycle;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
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
 */
public class VideoActivity extends AppCompatActivity {
    private ExoPlayer player;
    private MediaSession session;
    private PlayerView view;
    private Rational ratio = new Rational(16, 9);

    @OptIn(markerClass = UnstableApi.class)
    @Override
    protected void onCreate(Bundle state) {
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
        root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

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
        long start = getIntent().getLongExtra("time", 0);
        if (start > 0) player.seekTo(start);
        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean playing) {
                // Android 12+ decides from these params alone whether leaving the app opens the
                // floating window: on while the video plays, off once paused or finished.
                pipParams();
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
        player.play();
        pipParams();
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
