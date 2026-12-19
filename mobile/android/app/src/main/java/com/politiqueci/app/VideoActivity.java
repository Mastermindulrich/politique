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
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.ui.PlayerView;

/**
 * A video from a post, full screen in Android's own player (Media3, PolitiqueMediaPlugin.playVideo):
 * hardware decoding, the system's controls, and a floating window (picture in picture) when the
 * member leaves while it plays, as YouTube and WhatsApp do.
 */
public class VideoActivity extends AppCompatActivity {
    private ExoPlayer player;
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

        player = new ExoPlayer.Builder(this).build();
        view.setPlayer(player);
        player.setMediaItem(MediaItem.fromUri(url));
        long start = getIntent().getLongExtra("time", 0);
        if (start > 0) player.seekTo(start);
        player.addListener(new Player.Listener() {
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
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Closed from the floating window, or left without it: stop the sound.
        if (player != null && !(Build.VERSION.SDK_INT >= 24 && isInPictureInPictureMode())) player.pause();
    }

    @Override
    protected void onDestroy() {
        if (player != null) player.release();
        player = null;
        super.onDestroy();
    }
}
