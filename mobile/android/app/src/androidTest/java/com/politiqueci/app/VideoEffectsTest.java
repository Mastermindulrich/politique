package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.util.Base64;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.webrtc.JavaI420Buffer;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.VideoFrame;
import org.webrtc.VideoProcessor;

/**
 * The real video effects, as a call uses them: camera pictures in, pictures for the encoder out, on
 * the phone's graphics chip and with the models of the app. Compared with what the website's shader
 * makes of the same photo (mobile/ios/checks/effects, a public-domain NASA portrait). Run by
 * smoke/emulator-smoke.sh.
 */
@RunWith(AndroidJUnit4.class)
public class VideoEffectsTest {
    private static final String TAG = "EffectsTest";

    private Context app;
    private VideoProcessor camera;
    private final LinkedBlockingQueue<int[]> out = new LinkedBlockingQueue<>();
    private Bitmap photo;
    private JSONObject site;
    private int w, h;
    private long clock = 1_000_000_000L;

    private static byte[] asset(String name) throws Exception {
        try (InputStream in = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open(name)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] part = new byte[1 << 16];
            for (int r; (r = in.read(part)) > 0; ) b.write(part, 0, r);
            return b.toByteArray();
        }
    }

    @Before
    public void open() throws Exception {
        app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        byte[] jpeg = asset("face.jpg");
        photo = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
        w = photo.getWidth();
        h = photo.getHeight();
        site = new JSONObject(new String(asset("website.json"), StandardCharsets.UTF_8));
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> {
            // As opening a call does.
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(app).createInitializationOptions());
            camera = VideoEffects.get(app).processor();
        });
        camera.setSink(frame -> {
            VideoFrame.I420Buffer b = frame.getBuffer().toI420();
            int[] p = null;
            if (b != null) {
                p = pixels(b, frame.getRotation());
                b.release();
            }
            out.add(p == null ? new int[0] : p);
        });
    }

    @After
    public void close() {
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> VideoEffects.get(app).clear());
    }

    private void show(JSONObject look) throws Exception {
        CompletableFuture<String> done = new CompletableFuture<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> VideoEffects.get(app).set(look, e -> done.complete(e == null ? "ready" : e)));
        assertEquals("the look is ready", "ready", done.get(30, TimeUnit.SECONDS));
    }

    private static JSONObject look(String key, Object value) throws Exception {
        JSONObject o = new JSONObject("{\"matrix\":[1,0,0,0,0,1,0,0,0,0,1,0],\"style\":0,\"touch\":false,\"low\":false,\"blur\":0,\"imageKey\":\"\",\"face\":\"none\"}");
        return o.put(key, value);
    }

    /** The photo as a camera held `turn` degrees off gives it. */
    private VideoFrame shot(int turn) {
        boolean side = turn == 90 || turn == 270;
        int cw = side ? h : w, ch = side ? w : h;
        int[] argb = new int[w * h];
        photo.getPixels(argb, 0, w, 0, 0, w, h);
        JavaI420Buffer b = JavaI420Buffer.allocate(cw, ch);
        ByteBuffer yb = b.getDataY(), ub = b.getDataU(), vb = b.getDataV();
        for (int y = 0; y < ch; y++) {
            for (int x = 0; x < cw; x++) {
                int px = turn == 90 ? w - 1 - y : turn == 180 ? w - 1 - x : turn == 270 ? y : x;
                int py = turn == 90 ? x : turn == 180 ? h - 1 - y : turn == 270 ? h - 1 - x : y;
                int c = argb[py * w + px];
                double r = Color.red(c), g = Color.green(c), bl = Color.blue(c), l = 0.299 * r + 0.587 * g + 0.114 * bl;
                yb.put(y * b.getStrideY() + x, (byte) Math.round(16 + l * 219 / 255));
                if (x % 2 == 0 && y % 2 == 0) {
                    ub.put(y / 2 * b.getStrideU() + x / 2, (byte) Math.round(128 + (bl - l) / 1.772 * 224 / 255));
                    vb.put(y / 2 * b.getStrideV() + x / 2, (byte) Math.round(128 + (r - l) / 1.402 * 224 / 255));
                }
            }
        }
        clock += 33_000_000L;
        return new VideoFrame(b, turn, clock);
    }

    private int[] pixels(VideoFrame.I420Buffer b, int turn) {
        if (turn != 0 || b.getWidth() != w || b.getHeight() != h) return new int[0];
        int[] p = new int[w * h];
        ByteBuffer yb = b.getDataY(), ub = b.getDataU(), vb = b.getDataV();
        for (int y = 0; y < h; y++) {
            for (int x = 0; x < w; x++) {
                double l = ((yb.get(y * b.getStrideY() + x) & 0xFF) - 16) * 255 / 219.0;
                double u = ((ub.get(y / 2 * b.getStrideU() + x / 2) & 0xFF) - 128) * 255 / 224.0;
                double v = ((vb.get(y / 2 * b.getStrideV() + x / 2) & 0xFF) - 128) * 255 / 224.0;
                double r = l + 1.402 * v, bl = l + 1.772 * u;
                p[y * w + x] = Color.rgb(cut(r), cut((l - 0.299 * r - 0.114 * bl) / 0.587), cut(bl));
            }
        }
        return p;
    }

    private static int cut(double v) {
        return (int) Math.max(0, Math.min(255, Math.round(v)));
    }

    private int[] draw(int turn) throws Exception {
        VideoFrame f = shot(turn);
        camera.onFrameCaptured(f);
        f.release();
        int[] p = out.poll(20, TimeUnit.SECONDS);
        assertNotNull("a picture came out", p);
        assertEquals("upright, same size", w * h, p.length);
        // The next one is only taken once this one is let go.
        Thread.sleep(30);
        return p;
    }

    /** 24 x 32 averages, as in website.json. */
    private double[] grid(int[] p) {
        double[] g = new double[24 * 32 * 3];
        for (int y = 0; y < 640; y++) {
            for (int x = 0; x < 480; x++) {
                int c = p[y * w + x], o = (y / 20 * 24 + x / 20) * 3;
                g[o] += Color.red(c) / 400.0;
                g[o + 1] += Color.green(c) / 400.0;
                g[o + 2] += Color.blue(c) / 400.0;
            }
        }
        return g;
    }

    private double[] website(String name) throws Exception {
        byte[] b = Base64.decode(site.getJSONObject("looks").getJSONObject(name).getString("grid"), Base64.DEFAULT);
        double[] g = new double[b.length];
        for (int i = 0; i < b.length; i++) g[i] = b[i] & 0xFF;
        return g;
    }

    private static double apart(double[] a, double[] b) {
        double s = 0;
        for (int i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
        return s / a.length;
    }

    @Test
    public void everyLookIsTheWebsites() throws Exception {
        JSONObject looks = site.getJSONObject("looks");
        StringBuilder wrong = new StringBuilder();
        for (Iterator<String> it = looks.keys(); it.hasNext(); ) {
            String name = it.next();
            if (name.equals("none-none-none--")) continue; // the camera's own picture passes untouched
            JSONObject look = looks.getJSONObject(name).getJSONObject("look");
            if (!look.getString("imageKey").isEmpty()) continue; // another picture behind: see the wall below
            show(look);
            // Neon and the video tape move: the website's pictures were taken at 12.34 s (shot() adds 33 ms).
            clock = (clock / 1_000_000_000_000L + 1) * 1_000_000_000_000L + 12_307_000_000L;
            double d = apart(website(name), grid(draw(0)));
            Log.i(TAG, String.format("%s: %.2f of 255 from the website", name, d));
            if (d > 3) wrong.append(name).append(' ').append(d).append('\n');
        }
        assertEquals("looks unlike the website's", "", wrong.toString());
    }

    @Test
    public void everyWayToHoldTheCameraComesOutUpright() throws Exception {
        show(look("low", true));
        double[] want = website("none-none-none--low");
        for (int turn : new int[] {0, 90, 180, 270}) {
            double d = apart(want, grid(draw(turn)));
            Log.i(TAG, String.format("turned %d: %.2f", turn, d));
            assertTrue("turned " + turn + ": " + d, d < 3);
        }
    }

    @Test
    public void theWallIsReplacedAndTheFaceIsNot() throws Exception {
        Bitmap wall = Bitmap.createBitmap(90, 60, Bitmap.Config.ARGB_8888);
        new Canvas(wall).drawColor(Color.rgb(0, 204, 0));
        ByteArrayOutputStream jpeg = new ByteArrayOutputStream();
        wall.compress(Bitmap.CompressFormat.JPEG, 95, jpeg);
        show(look("imageKey", "wall").put("image", "data:image/jpeg;base64," + Base64.encodeToString(jpeg.toByteArray(), Base64.NO_WRAP)));
        int[] p = null;
        for (int i = 0; i < 3; i++) p = draw(90);
        int behind = p[100 * w + 330], face = p[150 * w + 204], was = photo.getPixel(204, 150);
        Log.i(TAG, "behind " + Integer.toHexString(behind) + ", face " + Integer.toHexString(face) + ", was " + Integer.toHexString(was));
        assertTrue("the wall is green", Color.red(behind) < 25 && Math.abs(Color.green(behind) - 204) < 25 && Color.blue(behind) < 25);
        assertTrue("the face is the person's", Math.abs(Color.red(face) - Color.red(was)) < 20 && Math.abs(Color.green(face) - Color.green(was)) < 20);
    }

    @Test
    public void theCrownSitsOnTheHead() throws Exception {
        show(look("face", "crown"));
        int[] p = null;
        for (int i = 0; i < 4; i++) p = draw(270);
        int gold = gold(p), chin = 0;
        for (int y = 200; y < 215; y++) {
            for (int x = 190; x < 215; x++) chin += Math.abs(Color.green(p[y * w + x]) - Color.green(photo.getPixel(x, y)));
        }
        Log.i(TAG, "gold points " + gold + ", chin changed by " + chin / 375.0);
        assertTrue("a crown above the forehead: " + gold, gold > 600);
        assertTrue("the chin is untouched: " + chin / 375.0, chin / 375.0 < 12);
    }

    /** A phone that stalls between two pictures: the crown must not blink off on either of the next ones. */
    @Test
    public void theCrownStaysWhenThePhoneStalls() throws Exception {
        show(look("face", "crown"));
        for (int i = 0; i < 4; i++) draw(0);
        for (int i = 0; i < 4; i++) {
            Thread.sleep(450);
            int gold = gold(draw(0));
            assertTrue("a crown on picture " + i + " after a stall: " + gold, gold > 600);
        }
    }

    /** Gold points above the forehead (website.json gives the top of the face at 207, 88). */
    private int gold(int[] p) {
        int gold = 0;
        for (int y = 40; y < 80; y++) {
            for (int x = 170; x < 245; x++) {
                int c = p[y * w + x];
                if (Color.red(c) > 170 && Color.green(c) > 120 && Color.blue(c) < 140 && Color.red(c) - Color.blue(c) > 80) gold++;
            }
        }
        return gold;
    }

    @Test
    public void noEffectLeavesThePictureAlone() throws Exception {
        show(look("low", true));
        draw(0);
        show(look("low", false));
        assertTrue(apart(website("none-none-none--"), grid(draw(0))) < 2);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> assertEquals("", VideoEffects.get(app).tag()));
        assertNull(out.poll());
    }
}
