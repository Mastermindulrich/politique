package com.politiqueci.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.opengl.GLES20;
import android.opengl.GLUtils;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Log;
import androidx.annotation.Nullable;
import com.google.mediapipe.framework.image.ByteBufferExtractor;
import com.google.mediapipe.framework.image.ByteBufferImageBuilder;
import com.google.mediapipe.framework.image.MPImage;
import com.google.mediapipe.tasks.components.containers.Category;
import com.google.mediapipe.tasks.components.containers.NormalizedLandmark;
import com.google.mediapipe.tasks.core.BaseOptions;
import com.google.mediapipe.tasks.core.Delegate;
import com.google.mediapipe.tasks.vision.core.RunningMode;
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarker;
import com.google.mediapipe.tasks.vision.facelandmarker.FaceLandmarkerResult;
import com.google.mediapipe.tasks.vision.imagesegmenter.ImageSegmenter;
import com.google.mediapipe.tasks.vision.imagesegmenter.ImageSegmenterResult;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;
import org.webrtc.EglBase;
import org.webrtc.GlRectDrawer;
import org.webrtc.GlShader;
import org.webrtc.GlTextureFrameBuffer;
import org.webrtc.TextureBufferImpl;
import org.webrtc.VideoFrame;
import org.webrtc.VideoFrameDrawer;
import org.webrtc.VideoProcessor;
import org.webrtc.VideoSink;
import org.webrtc.YuvConverter;

/**
 * Video effects of native calls and lives: colour filters, drawn styles, touch-up, low light,
 * background blur or picture, and face effects. All computed on the phone; no picture leaves it.
 * iPhone twin: EffectsRenderer.swift. Website: lib/call-effects.ts (same looks, same numbers).
 *
 * Every camera of the app sends its frames through a {@link #processor()} (NativeCallEngine,
 * NativeLive). With no effect on, a frame goes straight on, untouched and at no cost. With one, it
 * is drawn on this class's own thread by the graphics chip, and the result is a texture the encoder
 * and the screen use as they would the camera's. A frame that arrives while one is being drawn is
 * dropped, so a slow phone sends fewer images rather than late ones.
 *
 * Background and face effects use Google's MediaPipe with the same two small models as the website,
 * inside the app (assets/effects), read the first time one is picked and let go when the call ends.
 */
final class VideoEffects {

    private static final String TAG = "PolitiqueEffects";
    /** Long side of the picture sent with effects on, as on the website (lives). */
    private static final int OUT_LONG = 1280;
    /** Long side of the small copy the blurs and the models work on. */
    private static final int SMALL_LONG = 320;

    /** What to draw, as the page describes it (nativeLook in lib/call-effects.ts). */
    static final class Look {
        final float[] matrix = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0};
        int style;
        boolean touch, low;
        /** Background: 0 none, 1 blurred by `blur`, 2 a picture. */
        int background;
        float blur;
        /** Names the background picture; the picture itself comes once. */
        String imageKey = "";
        String face = "none";

        boolean plain() {
            if (style != 0 || touch || low || background != 0 || !"none".equals(face)) return false;
            for (int i = 0; i < 12; i++) if (matrix[i] != (i % 5 == 0 && i < 11 ? 1 : 0)) return false;
            return true;
        }

        static Look read(JSONObject o) {
            Look k = new Look();
            JSONArray m = o.optJSONArray("matrix");
            if (m != null && m.length() == 12) for (int i = 0; i < 12; i++) k.matrix[i] = (float) m.optDouble(i, 0);
            k.style = o.optInt("style", 0);
            k.touch = o.optBoolean("touch");
            k.low = o.optBoolean("low");
            k.blur = (float) o.optDouble("blur", 0);
            k.imageKey = o.optString("imageKey", "");
            k.background = k.blur > 0 ? 1 : k.imageKey.isEmpty() ? 0 : 2;
            k.face = o.optString("face", "none");
            return k;
        }
    }

    private static VideoEffects one;

    static synchronized VideoEffects get(Context ctx) {
        if (one == null) one = new VideoEffects(ctx.getApplicationContext());
        return one;
    }

    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** What the page wrote with the look (its own names), given back to a page that was reloaded. */
    private String tag = "";
    /** Null: frames go straight on. */
    @Nullable private volatile Look look;
    /** A frame is waiting or being drawn. */
    private volatile boolean busy;

    private VideoEffects(Context ctx) {
        this.ctx = ctx;
    }

    // ---------------------------------------------------------------------------------------
    // what the page asks (main thread)
    // ---------------------------------------------------------------------------------------

    private volatile int asked;
    /** Gets a look ready, one after the other in the order asked. */
    private final ExecutorService loader = Executors.newSingleThreadExecutor(r -> new Thread(r, "politique-effects-load"));

    /**
     * Shows this look from the next frame on. `done` gets null once everything it needs is ready
     * (the first background or face effect reads its model), or an error code.
     */
    void set(JSONObject o, Consumer<String> done) {
        Look k = Look.read(o);
        String data = o.optString("image", "");
        int n = ++asked;
        if (k.plain()) {
            look = null;
            tag = "";
            if (handler != null) handler.post(this::rest);
            done.accept(null);
            return;
        }
        loader.execute(() -> {
            String err = null;
            try {
                // Read here, not on the drawing thread: the picture keeps moving meanwhile.
                if (!data.isEmpty() && k.background == 2) {
                    byte[] raw = Base64.decode(data.substring(data.indexOf(',') + 1), Base64.DEFAULT);
                    Bitmap b = BitmapFactory.decodeByteArray(raw, 0, raw.length);
                    if (b == null) throw new IOException("bad picture");
                    synchronized (this) {
                        image = b;
                        imageKey = k.imageKey;
                    }
                }
                thread();
                readModels(k);
            } catch (Throwable e) {
                Log.w(TAG, "effect not ready", e);
                err = "failed";
            }
            String result = err;
            main.post(() -> {
                if (n == asked && result == null) {
                    // Picked again after the graphics chip refused the last one: tried again. Without this the
                    // page showed the effect as on while the plain picture went out, the room behind included.
                    failures = 0;
                    broken = false;
                    look = k;
                    tag = o.optString("tag", "");
                }
                done.accept(result);
            });
        });
    }

    /** The call or live is over: the next one starts with the plain camera, and the memory goes back. */
    void clear() {
        int n = ++asked;
        look = null;
        tag = "";
        broken = false;
        failures = 0;
        synchronized (this) {
            image = null;
            imageKey = "";
        }
        if (handler != null) {
            handler.post(() -> {
                rest();
                synchronized (VideoEffects.this) {
                    if (n != asked) return; // the next call already asked for one
                    if (segmenter != null) segmenter.close();
                    if (faces != null) faces.close();
                    segmenter = null;
                    faces = null;
                }
            });
        }
    }

    /** The `tag` of the look being shown, empty with none (main thread). */
    String tag() {
        return look == null ? "" : tag;
    }

    // ---------------------------------------------------------------------------------------
    // the models
    // ---------------------------------------------------------------------------------------

    @Nullable private ImageSegmenter segmenter;
    @Nullable private FaceLandmarker faces;
    @Nullable private Bitmap image;
    private String imageKey = "";

    private ByteBuffer asset(String name) throws IOException {
        try (InputStream in = ctx.getAssets().open("effects/" + name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 20);
            byte[] part = new byte[1 << 16];
            for (int r; (r = in.read(part)) > 0; ) out.write(part, 0, r);
            ByteBuffer b = ByteBuffer.allocateDirect(out.size()).order(ByteOrder.nativeOrder());
            b.put(out.toByteArray());
            b.rewind();
            return b;
        }
    }

    /** On the processor, not the graphics chip: steady on every phone, and the chip is busy drawing. */
    private BaseOptions model(String name) throws IOException {
        return BaseOptions.builder().setModelAssetBuffer(asset(name)).setDelegate(Delegate.CPU).build();
    }

    private void readModels(Look k) throws IOException {
        if (k.background != 0 && segmenter == null) {
            ImageSegmenter s = ImageSegmenter.createFromOptions(ctx, ImageSegmenter.ImageSegmenterOptions.builder()
                .setBaseOptions(model("selfie_segmenter.tflite"))
                .setRunningMode(RunningMode.VIDEO)
                .setOutputCategoryMask(false)
                .setOutputConfidenceMasks(true)
                .build());
            synchronized (this) {
                segmenter = s;
            }
        }
        if (!"none".equals(k.face) && faces == null) {
            FaceLandmarker f = FaceLandmarker.createFromOptions(ctx, FaceLandmarker.FaceLandmarkerOptions.builder()
                .setBaseOptions(model("face_landmarker.task"))
                .setRunningMode(RunningMode.VIDEO)
                .setNumFaces(1)
                // Mouth open, smile, eyebrows: what makes the dragon breathe fire and the hearts fly.
                .setOutputFaceBlendshapes(true)
                .build());
            synchronized (this) {
                faces = f;
            }
        }
    }

    // ---------------------------------------------------------------------------------------
    // frames
    // ---------------------------------------------------------------------------------------

    /** Goes between one camera and its VideoSource (VideoSource.setVideoProcessor). */
    VideoProcessor processor() {
        return new VideoProcessor() {
            @Nullable private volatile VideoSink sink;

            @Override
            public void setSink(@Nullable VideoSink s) {
                sink = s;
            }

            @Override
            public void onCapturerStarted(boolean success) {}

            @Override
            public void onCapturerStopped() {}

            @Override
            public void onFrameCaptured(VideoFrame frame) {
                VideoSink to = sink;
                if (to == null) return;
                Look k = look;
                Handler h = handler;
                // Also with no look: a plain picture must not overtake the last drawn one.
                if (busy) return;
                if (k == null || h == null || broken) {
                    to.onFrame(frame);
                    return;
                }
                busy = true;
                frame.retain();
                boolean posted = h.post(() -> {
                    VideoFrame out = null;
                    try {
                        out = draw(frame, k);
                    } catch (Throwable e) {
                        fail(e);
                    } finally {
                        frame.release();
                        busy = false;
                    }
                    if (out == null) return;
                    VideoSink now = sink;
                    if (now != null) now.onFrame(out);
                    out.release();
                });
                if (!posted) {
                    frame.release();
                    busy = false;
                }
            }
        };
    }

    /** The graphics chip refused several pictures in a row: the plain camera goes out again. */
    private volatile boolean broken;
    private volatile int failures;
    /** Tells the page the effects stopped (main thread). */
    @Nullable Runnable onFail;

    private void fail(Throwable e) {
        Log.w(TAG, "frame not drawn", e);
        if (++failures < 5) return;
        broken = true;
        look = null;
        main.post(() -> {
            if (onFail != null) onFail.run();
        });
    }

    // Everything below runs on the drawing thread.

    @Nullable private volatile Handler handler;
    private EglBase egl;
    private VideoFrameDrawer frameDrawer;
    private GlRectDrawer rectDrawer;
    private YuvConverter yuv;
    private GlShader copy, paint;
    private GlTextureFrameBuffer upright, small;
    private final ArrayDeque<GlTextureFrameBuffer> pool = new ArrayDeque<>();
    private int maskTex, bgTex, overTex;
    private FloatBuffer quad;
    private ByteBuffer pixels, maskBytes;
    private byte[] mask;
    private int maskW, maskH;
    private String bgLoaded = "";
    private float bgRatio = 1;
    private Bitmap over;
    private BitmapPen pen;
    private final FaceArt art = new FaceArt(Math::random);
    private final FaceArt.Smoother smooth = new FaceArt.Smoother();
    private final FaceArt.Expr expr = new FaceArt.Expr();
    @Nullable private double[] pts;
    private long ptsAt, lastMs, frameNo;
    /** How long a face that is no longer found keeps its effect, in ms (as lib/call-effects.ts). */
    private static final long FACE_KEPT = 400;
    private String lastFace = "none";
    /** How long the person mask takes on this phone, in ms (moving average): a slow phone reuses it for a frame or two. */
    private double maskCost;

    private synchronized void thread() {
        if (handler != null) return;
        EglBase.Context share = NativeCallEngine.get(ctx).egl().getEglBaseContext();
        HandlerThread t = new HandlerThread("politique-effects");
        t.start();
        Handler h = new Handler(t.getLooper());
        h.post(() -> {
            try {
                egl = EglBase.create(share, EglBase.CONFIG_PIXEL_BUFFER);
                egl.createDummyPbufferSurface();
                egl.makeCurrent();
                setup();
            } catch (Throwable e) {
                failures = 5;
                fail(e);
            }
        });
        handler = h;
    }

    private void setup() {
        frameDrawer = new VideoFrameDrawer();
        rectDrawer = new GlRectDrawer();
        yuv = new YuvConverter();
        copy = new GlShader(EffectsShader.VERTEX, EffectsShader.COPY);
        paint = new GlShader(EffectsShader.VERTEX, EffectsShader.LOOK);
        upright = new GlTextureFrameBuffer(GLES20.GL_RGBA);
        small = new GlTextureFrameBuffer(GLES20.GL_RGBA);
        quad = ByteBuffer.allocateDirect(32).order(ByteOrder.nativeOrder()).asFloatBuffer();
        quad.put(new float[] {-1, -1, 1, -1, -1, 1, 1, 1}).rewind();
        int[] ids = new int[3];
        GLES20.glGenTextures(3, ids, 0);
        maskTex = ids[0];
        bgTex = ids[1];
        overTex = ids[2];
        for (int id : ids) {
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
            GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        }
    }

    /** No effect on: nothing of the last picture is kept for the next one. */
    private void rest() {
        mask = null;
        pts = null;
        bgLoaded = "";
        smooth.reset();
        expr.clear();
        art.clear();
        while (!pool.isEmpty()) pool.poll().release();
    }

    private static int even(double n) {
        return Math.max(2, (int) Math.round(n / 2) * 2);
    }

    VideoFrame draw(VideoFrame frame, Look k) {
        int fw = frame.getRotatedWidth(), fh = frame.getRotatedHeight();
        double s = Math.min(1, OUT_LONG / (double) Math.max(fw, fh));
        int w = even(fw * s), h = even(fh * s);
        double ss = SMALL_LONG / (double) Math.max(w, h);
        int sw = even(w * ss), sh = even(h * ss);
        if (upright.getWidth() != w || upright.getHeight() != h) {
            upright.setSize(w, h);
            small.setSize(sw, sh);
            while (!pool.isEmpty()) pool.poll().release();
            mask = null;
            pts = null;
            smooth.reset();
        }
        long ms = Math.max(SystemClock.uptimeMillis(), lastMs + 1);
        lastMs = ms;
        frameNo++;

        // The camera's frame, upright, first row first.
        GLES20.glDisable(GLES20.GL_BLEND);
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, upright.getFrameBufferId());
        Matrix flip = new Matrix();
        flip.preTranslate(0.5f, 0.5f);
        flip.preScale(1, -1);
        flip.preTranslate(-0.5f, -0.5f);
        frameDrawer.drawFrame(frame, rectDrawer, flip, 0, 0, w, h);

        if (!k.face.equals(lastFace)) {
            lastFace = k.face;
            art.clear();
        }
        boolean face = !"none".equals(k.face);
        boolean models = k.background != 0 || face;
        if (models || k.touch || (k.style >= 1 && k.style <= 3)) {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, small.getFrameBufferId());
            GLES20.glViewport(0, 0, sw, sh);
            copy.useProgram();
            texture(0, upright.getTextureId());
            GLES20.glUniform1i(copy.getUniformLocation("uVid"), 0);
            GLES20.glUniform2f(copy.getUniformLocation("uStep"), 1f / sw, 1f / sh);
            GLES20.glUniform1f(copy.getUniformLocation("uFlip"), 0);
            fillFrame(copy);
        }

        int bg = 0;
        double[] seen = null;
        synchronized (this) {
            // A slow phone keeps the last mask for a frame or two instead of sending fewer images.
            int every = maskCost > 45 ? 3 : maskCost > 24 ? 2 : 1;
            boolean newMask = k.background != 0 && segmenter != null && (mask == null || frameNo % every == 0);
            // The face every other frame, kept and steadied in between. A place too old to draw is read
            // again at once: without it a picture that took long made the crown blink off on the next one.
            boolean newFace = face && faces != null && (frameNo % 2 == 0 || pts == null || ms - ptsAt >= FACE_KEPT);
            if (newMask || newFace) {
                readSmall(sw, sh);
                if (newMask) readMask(sw, sh, ms);
                if (newFace) readFace(sw, sh, w, h, ms);
            }
        }
        if (k.background == 0) mask = null;
        else {
            // Without the outline or the picture the room would show: no image at all is better.
            if (mask == null || (k.background == 2 && !loadBackground(k))) throw new IllegalStateException("no outline or no picture");
            bg = k.background;
        }
        if (face && pts != null && ms - ptsAt < FACE_KEPT) seen = pts;
        else expr.clear();

        boolean drawn = drawFace(k.face, seen, w, h, ms);

        GlTextureFrameBuffer out = pool.poll();
        if (out == null) out = new GlTextureFrameBuffer(GLES20.GL_RGBA);
        if (out.getWidth() != w || out.getHeight() != h) out.setSize(w, h);
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, out.getFrameBufferId());
        GLES20.glViewport(0, 0, w, h);
        paint.useProgram();
        texture(0, upright.getTextureId());
        texture(1, maskTex);
        texture(2, bgTex);
        texture(3, small.getTextureId());
        texture(4, overTex);
        String[] units = {"uVid", "uMask", "uBg", "uSmall", "uOver"};
        for (int i = 0; i < units.length; i++) GLES20.glUniform1i(paint.getUniformLocation(units[i]), i);
        float[] m = k.matrix;
        GLES20.glUniform3f(paint.getUniformLocation("uR"), m[0], m[1], m[2]);
        GLES20.glUniform3f(paint.getUniformLocation("uG"), m[4], m[5], m[6]);
        GLES20.glUniform3f(paint.getUniformLocation("uB"), m[8], m[9], m[10]);
        GLES20.glUniform3f(paint.getUniformLocation("uOff"), m[3], m[7], m[11]);
        GLES20.glUniform2f(paint.getUniformLocation("uPx"), 1f / sw, 1f / sh);
        float ratio = w / (float) h;
        set("uBgMode", bg);
        set("uStyle", k.style);
        set("uBlur", k.blur);
        set("uTouch", k.touch ? 0.7f : 0);
        set("uLow", k.low ? 1 : 0);
        // The camera's own clock: what moves in a look moves with the pictures.
        set("uTime", (frame.getTimestampNs() / 1_000_000 % 1_000_000) / 1000f);
        set("uAspect", ratio);
        set("uDraw", drawn ? 1 : 0);
        set("uFlip", 1);
        // "Cover": the background fills the picture, what sticks out is cropped.
        float bx = ratio < bgRatio ? ratio / bgRatio : 1, by = ratio < bgRatio ? 1 : bgRatio / ratio;
        GLES20.glUniform4f(paint.getUniformLocation("uBgMap"), bx, by, (1 - bx) / 2, (1 - by) / 2);
        float[] lens = seen == null ? null : FaceArt.lenses(k.face, seen, w, h);
        GLES20.glUniform4fv(paint.getUniformLocation("uW"), 3, lens == null ? new float[12] : lens, 0);
        fillFrame(paint);
        // The encoder and the screen read this texture from their own threads: drawn before they do.
        GLES20.glFinish();
        int err = GLES20.glGetError();
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
        if (err != GLES20.GL_NO_ERROR) {
            out.release();
            throw new IllegalStateException("gl error " + err);
        }
        failures = 0;
        GlTextureFrameBuffer mine = out;
        Handler back = handler;
        TextureBufferImpl buffer = new TextureBufferImpl(w, h, VideoFrame.TextureBuffer.Type.RGB, mine.getTextureId(), new Matrix(), back, yuv,
            () -> back.post(() -> recycle(mine)));
        return new VideoFrame(buffer, 0, frame.getTimestampNs());
    }

    private void recycle(GlTextureFrameBuffer b) {
        if (look == null || pool.size() >= 3) b.release();
        else pool.add(b);
    }

    private void set(String name, float v) {
        GLES20.glUniform1f(paint.getUniformLocation(name), v);
    }

    private static void texture(int unit, int id) {
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0 + unit);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id);
    }

    private void fillFrame(GlShader shader) {
        shader.setVertexAttribArray("p", 2, quad);
        GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
        GLES20.glDisableVertexAttribArray(shader.getAttribLocation("p"));
    }

    private void readSmall(int sw, int sh) {
        int size = sw * sh * 4;
        if (pixels == null || pixels.capacity() != size) pixels = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder());
        pixels.rewind();
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, small.getFrameBufferId());
        GLES20.glPixelStorei(GLES20.GL_PACK_ALIGNMENT, 1);
        GLES20.glReadPixels(0, 0, sw, sh, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, pixels);
        pixels.rewind();
    }

    private void readMask(int sw, int sh, long ms) {
        long t0 = SystemClock.elapsedRealtimeNanos();
        ImageSegmenterResult r = segmenter.segmentForVideo(new ByteBufferImageBuilder(pixels, sw, sh, MPImage.IMAGE_FORMAT_RGBA).build(), ms);
        double cost = (SystemClock.elapsedRealtimeNanos() - t0) / 1e6;
        maskCost = maskCost == 0 ? cost : maskCost * 0.9 + cost * 0.1;
        pixels.rewind();
        if (!r.confidenceMasks().isPresent() || r.confidenceMasks().get().isEmpty()) return;
        // The last one is the person (the only one with this model).
        List<MPImage> all = r.confidenceMasks().get();
        MPImage one = all.get(all.size() - 1);
        ByteBuffer raw = ByteBufferExtractor.extract(one).order(ByteOrder.nativeOrder());
        raw.rewind();
        FloatBuffer f = raw.asFloatBuffer();
        int n = one.getWidth() * one.getHeight();
        if (f.remaining() < n) return;
        // Blended with the previous mask: the outline of the person stops shimmering.
        boolean fresh = mask == null || mask.length != n;
        if (fresh) {
            mask = new byte[n];
            maskBytes = ByteBuffer.allocateDirect(n);
        }
        maskW = one.getWidth();
        maskH = one.getHeight();
        for (int i = 0; i < n; i++) {
            float v = Math.max(0, Math.min(1, f.get(i)));
            mask[i] = (byte) (fresh ? v * 255 : (mask[i] & 0xFF) * 0.35f + v * 165.75f);
        }
        maskBytes.rewind();
        maskBytes.put(mask).rewind();
        texture(1, maskTex);
        GLES20.glPixelStorei(GLES20.GL_UNPACK_ALIGNMENT, 1);
        GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_LUMINANCE, maskW, maskH, 0, GLES20.GL_LUMINANCE, GLES20.GL_UNSIGNED_BYTE, maskBytes);
    }

    private void readFace(int sw, int sh, int w, int h, long ms) {
        FaceLandmarkerResult r = faces.detectForVideo(new ByteBufferImageBuilder(pixels, sw, sh, MPImage.IMAGE_FORMAT_RGBA).build(), ms);
        pixels.rewind();
        if (r.faceLandmarks().isEmpty()) return;
        List<NormalizedLandmark> all = r.faceLandmarks().get(0);
        if (all.size() < 468) return;
        double[] raw = new double[FaceArt.MESH.length * 2];
        for (int i = 0; i < FaceArt.MESH.length; i++) {
            raw[2 * i] = all.get(FaceArt.MESH[i]).x() * w;
            raw[2 * i + 1] = all.get(FaceArt.MESH[i]).y() * h;
        }
        pts = smooth.apply(raw, ms, w * 0.3);
        ptsAt = ms;
        if (!r.faceBlendshapes().isPresent() || r.faceBlendshapes().get().isEmpty()) return;
        double jaw = 0, left = 0, right = 0, brows = 0;
        for (Category c : r.faceBlendshapes().get().get(0)) {
            switch (c.categoryName()) {
                case "jawOpen": jaw = c.score(); break;
                case "mouthSmileLeft": left = c.score(); break;
                case "mouthSmileRight": right = c.score(); break;
                case "browInnerUp": brows = c.score(); break;
                default: break;
            }
        }
        expr.follow(jaw, (left + right) / 2, brows);
    }

    private boolean loadBackground(Look k) {
        if (k.imageKey.equals(bgLoaded)) return true;
        Bitmap b;
        synchronized (this) {
            if (image == null || !k.imageKey.equals(imageKey)) return false;
            b = image;
        }
        texture(2, bgTex);
        GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, b, 0);
        bgRatio = b.getWidth() / (float) b.getHeight();
        bgLoaded = k.imageKey;
        return true;
    }

    /** The face drawing on its own see-through picture. False when there is nothing to draw. */
    private boolean drawFace(String id, @Nullable double[] at, int w, int h, long ms) {
        boolean lens = "bigEyes".equals(id) || "bigHead".equals(id);
        if ("none".equals(id) || lens) return false;
        // Three quarters of the picture's size: sharp on a phone, half the memory to move.
        int ow = even(w * 0.75), oh = even(h * 0.75);
        if (over == null || over.getWidth() != ow || over.getHeight() != oh) {
            over = Bitmap.createBitmap(ow, oh, Bitmap.Config.ARGB_8888);
            pen = new BitmapPen(new Canvas(over));
        }
        over.eraseColor(0);
        pen.start(ow / (float) w);
        double sec = ms / 1000.0;
        if (at != null) art.draw(pen, id, at, sec, expr);
        boolean flying = art.particles(pen, sec);
        pen.end();
        if (at == null && !flying) return false;
        texture(4, overTex);
        GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, over, 0);
        return true;
    }

    /** FaceArt's pen on an Android bitmap. */
    static final class BitmapPen implements FaceArt.Pen {
        private final Canvas c;
        private final Path path = new Path();
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF box = new RectF();
        private final PorterDuffXfermode add = new PorterDuffXfermode(PorterDuff.Mode.ADD);
        private final List<Object[]> kept = new ArrayList<>();
        private int color = 0xFF000000;
        @Nullable private Shader shade;
        private double alpha = 1;
        private boolean glow;

        BitmapPen(Canvas c) {
            this.c = c;
            line.setStyle(Paint.Style.STROKE);
        }

        void start(float scale) {
            kept.clear();
            alpha = 1;
            glow = false;
            shade = null;
            c.save();
            c.scale(scale, scale);
        }

        void end() {
            c.restore();
        }

        @Override public void save() {
            c.save();
            kept.add(new Object[] {color, shade, alpha, glow});
        }

        @Override public void restore() {
            c.restore();
            Object[] s = kept.remove(kept.size() - 1);
            color = (Integer) s[0];
            shade = (Shader) s[1];
            alpha = (Double) s[2];
            glow = (Boolean) s[3];
        }

        @Override public void translate(double x, double y) { c.translate((float) x, (float) y); }
        @Override public void rotate(double r) { c.rotate((float) Math.toDegrees(r)); }
        @Override public void scale(double x, double y) { c.scale((float) x, (float) y); }
        @Override public void alpha(double a) { alpha = Math.max(0, Math.min(1, a)); }
        @Override public void glow(boolean on) { glow = on; }

        @Override public void color(int argb) {
            color = argb;
            shade = null;
        }

        @Override public void linear(double x0, double y0, double x1, double y1, int[] colors, float[] at) {
            shade = new LinearGradient((float) x0, (float) y0, (float) x1, (float) y1, colors, at, Shader.TileMode.CLAMP);
        }

        @Override public void radial(double x, double y, double r, int[] colors, float[] at) {
            shade = new RadialGradient((float) x, (float) y, (float) Math.max(0.1, r), colors, at, Shader.TileMode.CLAMP);
        }

        @Override public void begin() { path.rewind(); }
        @Override public void move(double x, double y) { path.moveTo((float) x, (float) y); }
        @Override public void line(double x, double y) { path.lineTo((float) x, (float) y); }
        @Override public void quad(double cx, double cy, double x, double y) { path.quadTo((float) cx, (float) cy, (float) x, (float) y); }

        @Override public void curve(double ax, double ay, double bx, double by, double x, double y) {
            path.cubicTo((float) ax, (float) ay, (float) bx, (float) by, (float) x, (float) y);
        }

        @Override public void close() { path.close(); }
        @Override public void circle(double x, double y, double r) { path.addCircle((float) x, (float) y, (float) r, Path.Direction.CW); }

        @Override public void oval(double x, double y, double rx, double ry, double turn) {
            box.set((float) (x - rx), (float) (y - ry), (float) (x + rx), (float) (y + ry));
            if (turn == 0) {
                path.addOval(box, Path.Direction.CW);
                return;
            }
            Path o = new Path();
            o.addOval(box, Path.Direction.CW);
            Matrix m = new Matrix();
            m.setRotate((float) Math.toDegrees(turn), (float) x, (float) y);
            path.addPath(o, m);
        }

        @Override public void round(double x, double y, double w, double h, double r) {
            box.set((float) x, (float) y, (float) (x + w), (float) (y + h));
            path.addRoundRect(box, (float) r, (float) r, Path.Direction.CW);
        }

        private Paint paint() {
            fill.setShader(shade);
            fill.setColor(shade != null ? 0xFF000000 : color);
            fill.setAlpha((int) Math.round((shade != null ? 255 : color >>> 24) * alpha));
            fill.setXfermode(glow ? add : null);
            return fill;
        }

        @Override public void fill() { c.drawPath(path, paint()); }

        @Override public void stroke(int argb, double width) {
            line.setColor(argb);
            line.setAlpha((int) Math.round((argb >>> 24) * alpha));
            line.setStrokeWidth((float) width);
            c.drawPath(path, line);
        }

        @Override public void rect(double x, double y, double w, double h) {
            c.drawRect((float) x, (float) y, (float) (x + w), (float) (y + h), paint());
        }
    }
}
