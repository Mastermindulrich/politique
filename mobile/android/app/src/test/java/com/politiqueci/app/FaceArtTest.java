package com.politiqueci.app;

import static org.junit.Assert.assertEquals;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayDeque;
import java.util.Iterator;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * The face effects are the website's: every number each drawing sends to the canvas, in order, in
 * one sum, against the sums of tests/native-effects.test.mts (mobile/ios/checks/effects).
 */
public class FaceArtTest {
    private static final Path CHECKS = Paths.get("../../ios/checks/effects");

    private static JSONObject read(String name) throws Exception {
        return new JSONObject(new String(Files.readAllBytes(CHECKS.resolve(name)), StandardCharsets.UTF_8));
    }

    /** A pen that only counts. */
    private static final class Counter implements FaceArt.Pen {
        long n;
        double total;
        private int[] colors = {0xFF000000};
        private double[] place = {};
        private float[] at;
        private double alpha = 1;
        private boolean glow;
        private final ArrayDeque<Object[]> kept = new ArrayDeque<>();

        private void add(double... v) {
            for (double x : v) total += x * ((n++ % 101) + 1);
        }

        private static double value(int argb) {
            return (argb & 0xFFFFFFFFL) / 1e6;
        }

        private void paint() {
            add(place);
            for (int i = 0; i < colors.length; i++) {
                if (at != null) add(at[i]);
                add(value(colors[i]));
            }
            add(alpha, glow ? 1 : 0);
        }

        @Override public void save() { kept.push(new Object[] {colors, at, alpha, glow, place}); }

        @Override public void restore() {
            Object[] s = kept.pop();
            colors = (int[]) s[0];
            at = (float[]) s[1];
            alpha = (Double) s[2];
            glow = (Boolean) s[3];
            place = (double[]) s[4];
        }

        @Override public void translate(double x, double y) { add(x, y); }
        @Override public void rotate(double r) { add(r); }
        @Override public void scale(double x, double y) { add(x, y); }
        @Override public void alpha(double a) { alpha = a; }
        @Override public void glow(boolean on) { glow = on; }

        @Override public void color(int argb) {
            colors = new int[] {argb};
            at = null;
            place = new double[0];
        }

        @Override public void linear(double x0, double y0, double x1, double y1, int[] c, float[] a) {
            place = new double[] {x0, y0, x1, y1};
            colors = c;
            at = a;
        }

        @Override public void radial(double x, double y, double r, int[] c, float[] a) {
            place = new double[] {x, y, r};
            colors = c;
            at = a;
        }

        @Override public void begin() {}
        @Override public void move(double x, double y) { add(x, y); }
        @Override public void line(double x, double y) { add(x, y); }
        @Override public void quad(double cx, double cy, double x, double y) { add(cx, cy, x, y); }
        @Override public void curve(double ax, double ay, double bx, double by, double x, double y) { add(ax, ay, bx, by, x, y); }
        @Override public void close() {}
        @Override public void circle(double x, double y, double r) { add(x, y, r); }
        @Override public void oval(double x, double y, double rx, double ry, double turn) { add(x, y, rx, ry, turn); }
        @Override public void round(double x, double y, double w, double h, double r) { add(x, y, w, h, r); }
        @Override public void fill() { paint(); }
        @Override public void stroke(int argb, double width) { add(value(argb), width); }

        @Override public void rect(double x, double y, double w, double h) {
            add(x, y, w, h);
            paint();
        }
    }

    @Test
    public void everyDrawingIsTheWebsites() throws Exception {
        JSONArray flat = read("website.json").getJSONArray("points");
        double[] points = new double[flat.length()];
        for (int i = 0; i < points.length; i++) points[i] = flat.getDouble(i);
        JSONObject want = read("drawings.json");
        for (Iterator<String> it = want.keys(); it.hasNext(); ) {
            String id = it.next();
            long[] seed = {1};
            FaceArt art = new FaceArt(() -> (seed[0] = (seed[0] * 16807) % 2147483647L) / 2147483647.0);
            FaceArt.Expr doing = new FaceArt.Expr();
            doing.jaw = 0.5;
            doing.smile = 0.8;
            doing.brows = 0.6;
            Counter pen = new Counter();
            for (int i = 0; i < 4; i++) {
                double t = 10 + i / 30.0;
                art.draw(pen, id, points, t, doing);
                art.particles(pen, t);
            }
            assertEquals(id + ": number of values", want.getJSONArray(id).getLong(0), pen.n);
            assertEquals(id, want.getJSONArray(id).getDouble(1), pen.total, 0.05);
        }
    }
}
