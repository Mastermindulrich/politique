package com.politiqueci.app;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.media3.common.Effect;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.container.Mp4LocationData;
import androidx.media3.effect.FrameDropEffect;
import androidx.media3.effect.Presentation;
import androidx.media3.transformer.Composition;
import androidx.media3.transformer.DefaultEncoderFactory;
import androidx.media3.transformer.EditedMediaItem;
import androidx.media3.transformer.EditedMediaItemSequence;
import androidx.media3.transformer.Effects;
import androidx.media3.transformer.ExportException;
import androidx.media3.transformer.ExportResult;
import androidx.media3.transformer.InAppMp4Muxer;
import androidx.media3.transformer.ProgressHolder;
import androidx.media3.transformer.Transformer;
import androidx.media3.transformer.VideoEncoderSettings;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CountDownLatch;

/**
 * Makes a chosen video light on the phone before it is sent, with the phone's own video chip
 * (Media3 Transformer), as WhatsApp and X do and as the iPhone app does (AVAssetExportSession in
 * PolitiqueMediaPlugin.swift). What to do is decided by VideoRules. The place where it was filmed
 * never goes out, and the index is written first so that it starts playing before it is all there.
 */
@androidx.annotation.OptIn(markerClass = UnstableApi.class)
final class VideoLight {
    private static final String TAG = "PolitiqueVideo";
    /** No progress for this long: the phone's encoder is stuck (the original is then used). */
    private static final long STUCK_MS = 45_000;
    private static final long LOOK_MS = 400;

    interface Watch {
        void percent(int percent);
        boolean stopped();
    }

    /** What the phone says about a video; zeros for what it does not know. */
    static final class Facts {
        long bytes, durationMs;
        int width, height;
        float fps;
        boolean plain;
    }

    private VideoLight() {}

    static Facts look(Context ctx, Uri uri) {
        Facts f = new Facts();
        try (AssetFileDescriptor fd = ctx.getContentResolver().openAssetFileDescriptor(uri, "r")) {
            if (fd != null) f.bytes = Math.max(0, fd.getLength());
        } catch (Exception ignored) {}
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(ctx, uri);
            f.durationMs = number(r, MediaMetadataRetriever.METADATA_KEY_DURATION);
            f.width = (int) number(r, MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            f.height = (int) number(r, MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            if (number(r, MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) % 180 != 0) {
                int w = f.width;
                f.width = f.height;
                f.height = w;
            }
            if (Build.VERSION.SDK_INT >= 28 && f.durationMs > 0) {
                f.fps = number(r, MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT) * 1000f / f.durationMs;
            }
        } catch (Exception e) {
            Log.w(TAG, "unreadable video", e);
        } finally {
            try { r.release(); } catch (Exception ignored) {}
        }
        MediaExtractor x = new MediaExtractor();
        try {
            x.setDataSource(ctx, uri, null);
            for (int i = 0; i < x.getTrackCount(); i++) {
                String mime = x.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("video/")) f.plain = MimeTypes.VIDEO_H264.equals(mime);
            }
        } catch (Exception ignored) {
        } finally {
            x.release();
        }
        return f;
    }

    private static long number(MediaMetadataRetriever r, int key) {
        String s = r.extractMetadata(key);
        try { return s == null ? 0 : Long.parseLong(s.trim()); } catch (NumberFormatException e) { return 0; }
    }

    /**
     * Writes the light video to `out` and waits for it; never on the main thread. False (and no
     * file left) when the phone could not do it or the member stopped it.
     */
    static boolean make(Context ctx, Uri uri, Facts facts, VideoRules rules, File out, Watch watch) {
        Handler main = new Handler(Looper.getMainLooper());
        CountDownLatch over = new CountDownLatch(1);
        boolean[] ok = { false };
        // Transformer lives on one thread with a looper; its work happens on threads of its own.
        main.post(() -> {
            try {
                Transformer t = transformer(ctx, rules, new Transformer.Listener() {
                    @Override
                    public void onCompleted(Composition c, ExportResult result) {
                        ok[0] = true;
                        over.countDown();
                    }

                    @Override
                    public void onError(Composition c, ExportResult result, ExportException e) {
                        Log.w(TAG, "not made lighter: " + e.getErrorCodeName(), e);
                        over.countDown();
                    }
                });
                t.start(composition(uri, facts, rules), out.getPath());
                follow(main, t, over, watch);
            } catch (Throwable e) {
                Log.w(TAG, "not made lighter", e);
                over.countDown();
            }
        });
        try {
            over.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (!ok[0]) out.delete();
        else Mp4Tidy.tidy(out);
        return ok[0];
    }

    private static Transformer transformer(Context ctx, VideoRules rules, Transformer.Listener listener) {
        Transformer.Builder b = new Transformer.Builder(ctx)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .setMuxerFactory(new InAppMp4Muxer.Factory(entries -> entries.removeIf(e -> e instanceof Mp4LocationData)))
            .addListener(listener);
        if (rules.action == VideoRules.LIGHTEN) {
            b.setEncoderFactory(new DefaultEncoderFactory.Builder(ctx)
                .setRequestedVideoEncoderSettings(new VideoEncoderSettings.Builder().setBitrate(rules.bitrate).build())
                .setEnableFallback(true)
                .build());
        }
        return b.build();
    }

    private static Composition composition(Uri uri, Facts facts, VideoRules rules) {
        boolean lighten = rules.action == VideoRules.LIGHTEN;
        List<Effect> effects = new ArrayList<>();
        if (lighten) {
            // 60 images a second cost twice the bits for nothing on a phone's feed.
            if (facts.fps > 40) effects.add(FrameDropEffect.createDefaultFrameDropEffect(30));
            effects.add(Presentation.createForShortSide(rules.side));
        }
        EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(uri))
            .setEffects(new Effects(Collections.emptyList(), effects))
            .build();
        Composition.Builder c = new Composition.Builder(EditedMediaItemSequence.withAudioAndVideoFrom(Collections.singletonList(item)));
        // HDR would look grey on other screens; Android can only convert it from version 10 on.
        if (lighten && Build.VERSION.SDK_INT >= 29) c.setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL);
        return c.build();
    }

    /** Tells how far it is, and stops it when the member asks or when nothing moves any more. */
    private static void follow(Handler main, Transformer t, CountDownLatch over, Watch watch) {
        ProgressHolder holder = new ProgressHolder();
        int[] last = { -1 };
        long[] moved = { android.os.SystemClock.elapsedRealtime() };
        main.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (over.getCount() == 0) return;
                long now = android.os.SystemClock.elapsedRealtime();
                if (t.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE && holder.progress != last[0]) {
                    last[0] = holder.progress;
                    moved[0] = now;
                    watch.percent(holder.progress);
                }
                if (watch.stopped() || now - moved[0] > STUCK_MS) {
                    if (!watch.stopped()) Log.w(TAG, "stuck at " + last[0] + "%");
                    try { t.cancel(); } catch (Exception ignored) {}
                    over.countDown();
                    return;
                }
                main.postDelayed(this, LOOK_MS);
            }
        }, LOOK_MS);
    }
}
