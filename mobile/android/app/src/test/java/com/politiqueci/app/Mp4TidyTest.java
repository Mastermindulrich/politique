package com.politiqueci.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import org.junit.Test;

/** The index in front, no empty space, and every picture still found (Mp4Tidy). */
public class Mp4TidyTest {
    private static byte[] box(String type, byte[]... inside) throws Exception {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (byte[] b : inside) all.write(b);
        ByteBuffer out = ByteBuffer.allocate(8 + all.size());
        out.putInt(8 + all.size()).put(type.getBytes("US-ASCII")).put(all.toByteArray());
        return out.array();
    }

    private static byte[] places(boolean wide, long... at) {
        ByteBuffer b = ByteBuffer.allocate(8 + at.length * (wide ? 8 : 4));
        b.putInt(0).putInt(at.length);
        for (long a : at) if (wide) b.putLong(a); else b.putInt((int) a);
        return b.array();
    }

    private static byte[] index(long picture, long sound) throws Exception {
        return box("moov", box("mvhd", new byte[100]),
            box("trak", box("mdia", box("minf", box("stbl", box("stsz", new byte[12]), box("stco", places(false, picture, picture + 4)))))),
            box("trak", box("mdia", box("minf", box("stbl", box("co64", places(true, sound)))))));
    }

    private static File file(byte[]... boxes) throws Exception {
        File f = File.createTempFile("tidy", ".mp4");
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (byte[] b : boxes) all.write(b);
        Files.write(f.toPath(), all.toByteArray());
        return f;
    }

    private static final byte[] KIND = new byte[] { 'i', 's', 'o', 'm', 0, 0, 0, 1 };
    private static final byte[] FILM = "PICTUREsound".getBytes();

    private static void check(File f, int indexSize) throws Exception {
        assertTrue(Mp4Tidy.tidy(f));
        int data = 16 + indexSize + 8;
        ByteArrayOutputStream want = new ByteArrayOutputStream();
        want.write(box("ftyp", KIND));
        want.write(index(data, data + 7));
        want.write(box("mdat", FILM));
        assertArrayEquals(want.toByteArray(), Files.readAllBytes(f.toPath()));
        assertFalse(new File(f.getPath() + ".tidy").exists());
        f.delete();
    }

    @Test
    public void theEmptySpaceGoes() throws Exception {
        int size = index(0, 0).length, data = 16 + size + 5008 + 8;
        check(file(box("ftyp", KIND), index(data, data + 7), box("free", new byte[5000]), box("mdat", FILM)), size);
    }

    @Test
    public void theIndexComesToTheFront() throws Exception {
        int size = index(0, 0).length;
        check(file(box("ftyp", KIND), box("free", new byte[400]), box("mdat", FILM), index(16 + 408 + 8, 16 + 408 + 15)), size);
    }

    @Test
    public void whatItDoesNotKnowIsLeftAlone() throws Exception {
        for (byte[][] odd : new byte[][][] {
            { box("ftyp", KIND), box("mdat", FILM) },
            { box("ftyp", KIND), index(1, 1), box("moof", FILM), box("mdat", FILM) },
            { box("ftyp", KIND), index(1, 1), box("mdat", FILM), box("mdat", FILM) },
            { box("ftyp", KIND), index(500, 500), { 0, 0, 9, 9, 'm', 'd', 'a', 't' } },
            { new byte[3] },
        }) {
            File f = file(odd);
            byte[] before = Files.readAllBytes(f.toPath());
            assertFalse(Mp4Tidy.tidy(f));
            assertArrayEquals(before, Files.readAllBytes(f.toPath()));
            assertEquals(false, new File(f.getPath() + ".tidy").exists());
            f.delete();
        }
    }
}
