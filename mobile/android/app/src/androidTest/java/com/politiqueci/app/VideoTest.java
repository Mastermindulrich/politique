package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** A chosen video made light by the phone before it is sent (VideoLight). Run by smoke/emulator-smoke.sh. */
@RunWith(AndroidJUnit4.class)
public class VideoTest {
    private static final long MAX = 50L * 1024 * 1024;
    private Context app;

    @Before
    public void open() {
        app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    }

    private File asset(String name) throws Exception {
        File f = new File(app.getCacheDir(), name);
        try (InputStream in = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open(name); OutputStream out = new FileOutputStream(f)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
        }
        return f;
    }

    private static String about(File f, int key) throws Exception {
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(f.getPath());
            return r.extractMetadata(key);
        } finally {
            r.release();
        }
    }

    /** Whether the file's index comes before its pictures: it can start playing while it downloads. */
    private static boolean indexFirst(File f) throws Exception {
        try (DataInputStream in = new DataInputStream(new FileInputStream(f))) {
            while (true) {
                long size = in.readInt() & 0xffffffffL;
                byte[] name = new byte[4];
                in.readFully(name);
                String box = new String(name, "US-ASCII");
                if (box.equals("moov")) return true;
                if (box.equals("mdat")) return false;
                long left = (size == 1 ? in.readLong() - 8 : size) - 8;
                while (left > 0) left -= in.skipBytes((int) Math.min(left, 65536));
            }
        }
    }

    private File make(File in, int action, AtomicInteger told) throws Exception {
        VideoLight.Facts facts = VideoLight.look(app, Uri.fromFile(in));
        VideoRules rules = VideoRules.of(facts.bytes, facts.durationMs, facts.width, facts.height, facts.plain, MAX);
        assertEquals(action, rules.action);
        File out = new File(app.getCacheDir(), "made-" + in.getName());
        long t = System.currentTimeMillis();
        assertTrue("made", VideoLight.make(app, Uri.fromFile(in), facts, rules, out, new VideoLight.Watch() {
            @Override public void percent(int p) { told.set(p); }
            @Override public boolean stopped() { return false; }
        }));
        Log.i("VideoTest", in.getName() + " " + facts.width + "x" + facts.height + " " + in.length() / 1024 + " KB > " + out.length() / 1024 + " KB in " + (System.currentTimeMillis() - t) + " ms");
        assertNotNull("the original says where it was filmed", about(in, MediaMetadataRetriever.METADATA_KEY_LOCATION));
        assertNull("the place does not go out", about(out, MediaMetadataRetriever.METADATA_KEY_LOCATION));
        assertEquals("yes", about(out, MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO));
        assertEquals(facts.durationMs, Long.parseLong(about(out, MediaMetadataRetriever.METADATA_KEY_DURATION)), 250);
        assertTrue("index first", indexFirst(out));
        return out;
    }

    @Test
    public void aVideoFilmedUprightComesOutIn720p() throws Exception {
        File in = asset("phone-video.mp4");
        File out = make(in, VideoRules.LIGHTEN, new AtomicInteger());
        VideoLight.Facts made = VideoLight.look(app, Uri.fromFile(out));
        assertEquals("still upright", 720, made.width);
        assertEquals(1280, made.height);
        assertTrue(made.plain);
        out.delete();
        in.delete();
    }

    @Test
    public void aLightVideoKeepsItsPicture() throws Exception {
        File in = asset("light-video.mp4");
        File out = make(in, VideoRules.REWRAP, new AtomicInteger());
        VideoLight.Facts made = VideoLight.look(app, Uri.fromFile(out));
        assertEquals(480, made.width);
        assertEquals(270, made.height);
        assertEquals("not encoded again", in.length(), out.length(), in.length() / 10.0);
        out.delete();
        in.delete();
    }

    @Test
    public void stoppedOrBrokenLeavesNothing() throws Exception {
        File in = asset("phone-video.mp4");
        VideoLight.Facts facts = VideoLight.look(app, Uri.fromFile(in));
        VideoRules rules = VideoRules.of(facts.bytes, facts.durationMs, facts.width, facts.height, facts.plain, MAX);
        File out = new File(app.getCacheDir(), "stopped.mp4");
        VideoLight.Watch gone = new VideoLight.Watch() {
            @Override public void percent(int p) {}
            @Override public boolean stopped() { return true; }
        };
        // A fast phone may be done before it is asked to stop: the picker drops the file then.
        if (!VideoLight.make(app, Uri.fromFile(in), facts, rules, out, gone)) assertFalse(out.exists());
        out.delete();
        try (OutputStream o = new FileOutputStream(in)) { o.write(new byte[5000]); }
        assertEquals(VideoRules.COPY, VideoRules.of(5000, VideoLight.look(app, Uri.fromFile(in)).durationMs, 0, 0, false, MAX).action);
        assertFalse(VideoLight.make(app, Uri.fromFile(in), facts, rules, out, gone));
        assertFalse(out.exists());
        in.delete();
    }
}
