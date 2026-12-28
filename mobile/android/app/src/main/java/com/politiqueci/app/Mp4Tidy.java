package com.politiqueci.app;

import java.io.EOFException;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.List;

/**
 * Puts an MP4's index (moov) right behind its first box and drops the empty space, so the video
 * starts playing before it is all there and weighs only what it holds. Media3's own writer keeps
 * 400 KB of zeros in front of every file for that index: a fifth of a short clip, paid by whoever
 * sends it and whoever watches it. No Android class here: tested on the build machine (Mp4TidyTest).
 */
final class Mp4Tidy {
    private static final int FTYP = 0x66747970, MOOV = 0x6d6f6f76, MDAT = 0x6d646174, FREE = 0x66726565, SKIP = 0x736b6970;
    private static final int TRAK = 0x7472616b, MDIA = 0x6d646961, MINF = 0x6d696e66, STBL = 0x7374626c, STCO = 0x7374636f, CO64 = 0x636f3634;
    private static final long INDEX_MAX = 16 << 20;

    private static final class Box {
        final int type;
        final long start, size;

        Box(int type, long start, long size) {
            this.type = type;
            this.start = start;
            this.size = size;
        }
    }

    private Mp4Tidy() {}

    /** False when the file is not one it knows how to move: it is then left as it was, and still plays. */
    static boolean tidy(File file) {
        File next = new File(file.getPath() + ".tidy");
        try {
            if (!rewrite(file, next)) return false;
            return next.renameTo(file);
        } catch (IOException | RuntimeException e) {
            return false;
        } finally {
            next.delete();
        }
    }

    private static boolean rewrite(File file, File next) throws IOException {
        try (RandomAccessFile in = new RandomAccessFile(file, "r"); FileOutputStream os = new FileOutputStream(next)) {
            Box ftyp = null, moov = null, mdat = null;
            for (Box b : boxes(in)) {
                if (b.type == FTYP && ftyp == null) ftyp = b;
                else if (b.type == MOOV && moov == null) moov = b;
                else if (b.type == MDAT && mdat == null) mdat = b;
                else if (b.type != FREE && b.type != SKIP) return false;
            }
            if (ftyp == null || moov == null || mdat == null || moov.size > INDEX_MAX) return false;
            byte[] index = new byte[(int) moov.size];
            in.seek(moov.start);
            in.readFully(index);
            shift(ByteBuffer.wrap(index), 8, index.length, ftyp.size + moov.size - mdat.start);
            FileChannel from = in.getChannel(), to = os.getChannel();
            copy(from, ftyp, to);
            ByteBuffer whole = ByteBuffer.wrap(index);
            while (whole.hasRemaining()) to.write(whole);
            copy(from, mdat, to);
            return true;
        }
    }

    private static List<Box> boxes(RandomAccessFile in) throws IOException {
        List<Box> all = new ArrayList<>();
        long end = in.length(), at = 0;
        while (at + 8 <= end) {
            in.seek(at);
            long size = in.readInt() & 0xffffffffL;
            int type = in.readInt();
            if (size == 1) size = in.readLong();
            else if (size == 0) size = end - at;
            if (size < 8 || size > end - at) throw new IOException("broken box");
            all.add(new Box(type, at, size));
            at += size;
        }
        return all;
    }

    /** Every place in the file that the index names moves by `delta`. */
    private static void shift(ByteBuffer b, int from, int to, long delta) throws IOException {
        int at = from;
        while (at + 8 <= to) {
            int size = b.getInt(at), type = b.getInt(at + 4);
            if (size < 8 || size > to - at) throw new IOException("broken index");
            if (type == TRAK || type == MDIA || type == MINF || type == STBL) shift(b, at + 8, at + size, delta);
            else if (type == STCO || type == CO64) {
                int each = type == STCO ? 4 : 8, n = b.getInt(at + 12);
                if (n < 0 || 16L + (long) n * each > size) throw new IOException("broken index");
                for (int i = 0, p = at + 16; i < n; i++, p += each) {
                    long place = (each == 4 ? b.getInt(p) & 0xffffffffL : b.getLong(p)) + delta;
                    if (place < 0 || (each == 4 && place > 0xffffffffL)) throw new IOException("out of reach");
                    if (each == 4) b.putInt(p, (int) place);
                    else b.putLong(p, place);
                }
            }
            at += size;
        }
    }

    private static void copy(FileChannel from, Box box, FileChannel to) throws IOException {
        long at = box.start, left = box.size;
        while (left > 0) {
            long n = from.transferTo(at, left, to);
            if (n <= 0) throw new EOFException();
            at += n;
            left -= n;
        }
    }
}
