package com.politiqueci.app;

import java.util.ArrayList;
import java.util.List;
import java.util.function.DoubleSupplier;

/**
 * The face effects of calls and lives (puppy, dragon, crown, sash...), drawn with plain shapes: our
 * own artwork, the same drawings as lib/call-effects.ts on the website and FaceArt.swift on iPhone.
 * Nothing here touches Android: the shapes go to a Pen (VideoEffects draws them on a bitmap), so
 * the drawings are tested on the build machine (FaceArtTest).
 */
final class FaceArt {

    /** What a drawing needs, named after the web canvas. Colours are 0xAARRGGBB; save/restore keep everything. */
    interface Pen {
        void save();
        void restore();
        void translate(double x, double y);
        void rotate(double radians);
        void scale(double x, double y);
        void alpha(double a);
        /** Light added to what is under it (fire). */
        void glow(boolean on);
        void color(int argb);
        void linear(double x0, double y0, double x1, double y1, int[] colors, float[] at);
        void radial(double x, double y, double r, int[] colors, float[] at);
        void begin();
        void move(double x, double y);
        void line(double x, double y);
        void quad(double cx, double cy, double x, double y);
        void curve(double ax, double ay, double bx, double by, double x, double y);
        void close();
        void circle(double x, double y, double r);
        void oval(double x, double y, double rx, double ry, double turn);
        void round(double x, double y, double w, double h, double r);
        void fill();
        void stroke(int argb, double width);
        void rect(double x, double y, double w, double h);
    }

    /** The points of the MediaPipe face mesh the drawings use, in this order (x, y pairs). */
    static final int[] MESH = {234, 454, 33, 133, 263, 159, 145, 386, 374, 10, 4, 13, 14, 0, 50, 205, 280, 425, 152};
    static final int L = 0, R = 1, EYE_OUT_L = 2, EYE_IN_L = 3, EYE_OUT_R = 4, EYE_UP_L = 5, EYE_LOW_L = 6, EYE_UP_R = 7, EYE_LOW_R = 8,
        TOP = 9, NOSE = 10, LIP_UP = 11, LIP_LOW = 12, MOUTH_TOP = 13, CHEEK_L1 = 14, CHEEK_L2 = 15, CHEEK_R1 = 16, CHEEK_R2 = 17, CHIN = 18;

    /** What the face is doing, 0 to 1. */
    static final class Expr {
        double jaw, smile, brows;

        void clear() {
            jaw = smile = brows = 0;
        }

        void follow(double j, double s, double b) {
            jaw = jaw * 0.4 + j * 0.6;
            smile = smile * 0.4 + s * 0.6;
            brows = brows * 0.4 + b * 0.6;
        }
    }

    /**
     * Steadies the face points between frames with the "1€ filter" (Casiez, Roussel and Vogel, CHI
     * 2012, public method): strong smoothing while the face is still, light while it moves. Speeds
     * are in face widths per second, so it behaves the same near or far.
     */
    static final class Smoother {
        private static final double MIN_CUT = 1.5, BETA = 3, D_CUT = 1;
        private double[] x;
        private double[] dx;
        private long t;

        void reset() {
            x = null;
        }

        private static double alpha(double dt, double cut) {
            double tau = 1 / (2 * Math.PI * cut);
            return 1 / (1 + tau / dt);
        }

        double[] apply(double[] raw, long ms, double fallbackSize) {
            if (x == null || x.length != raw.length || ms - t > 600) {
                x = raw.clone();
                dx = new double[raw.length];
                t = ms;
                return x;
            }
            double size = Math.hypot(raw[2 * R] - raw[2 * L], raw[2 * R + 1] - raw[2 * L + 1]);
            if (size <= 0) size = fallbackSize;
            double dt = Math.max(0.001, (ms - t) / 1000.0);
            t = ms;
            double aD = alpha(dt, D_CUT);
            for (int i = 0; i < raw.length; i++) {
                double d = (raw[i] - x[i]) / size / dt;
                dx[i] += aD * (d - dx[i]);
                x[i] += alpha(dt, MIN_CUT + BETA * Math.abs(dx[i])) * (raw[i] - x[i]);
            }
            return x;
        }
    }

    private static final int FIRE = 0, HEART = 1, CONFETTI = 2;
    private static final int MAX_PARTS = 220;

    private static final class Part {
        int kind;
        double x, y, vx, vy, age, life, size, rot, vr;
        int col;
    }

    private final DoubleSupplier random;
    private List<Part> parts = new ArrayList<>();
    private double last;
    /** The points being drawn (MESH order) and what they give. */
    private double[] p;

    FaceArt(DoubleSupplier random) {
        this.random = random;
    }

    void clear() {
        parts.clear();
    }

    private double rnd(double a, double b) {
        return a + random.getAsDouble() * (b - a);
    }

    private void add(int kind, double x, double y, double vx, double vy, double life, double size, double rot, double vr, int col) {
        if (parts.size() >= MAX_PARTS) parts.remove(0);
        Part q = new Part();
        q.kind = kind;
        q.x = x;
        q.y = y;
        q.vx = vx;
        q.vy = vy;
        q.life = life;
        q.size = size;
        q.rot = rot;
        q.vr = vr;
        q.col = col;
        parts.add(q);
    }

    /** `a` (0 to 1) over the colour 0xRRGGBB. */
    static int tint(int rgb, double a) {
        return ((int) Math.round(Math.max(0, Math.min(1, a)) * 255) << 24) | (rgb & 0xFFFFFF);
    }

    /** Fire, hearts and confetti in the air: moved to `sec` and drawn. False when there are none. */
    boolean particles(Pen c, double sec) {
        double dt = last > 0 ? Math.min(0.05, sec - last) : 0.033;
        last = sec;
        if (parts.isEmpty()) return false;
        List<Part> keep = new ArrayList<>(parts.size());
        for (Part q : parts) {
            q.age += dt;
            if (q.age >= q.life) continue;
            q.x += q.vx * dt;
            q.y += q.vy * dt;
            q.rot += q.vr * dt;
            if (q.kind == CONFETTI) q.vy += q.size * 14 * dt; // falls
            if (q.kind == FIRE) q.vy -= q.size * 9 * dt; // hot air rises
            if (q.kind == HEART) q.vx += Math.sin(q.age * 6 + q.rot) * q.size * 2 * dt; // sways
            keep.add(q);
            double k = q.age / q.life;
            c.save();
            c.translate(q.x, q.y);
            if (q.kind == FIRE) {
                double r = q.size * (0.7 + k * 2.2);
                double a = (1 - k) * 0.85;
                c.glow(true);
                c.radial(0, 0, r, new int[] {
                    k < 0.35 ? tint(0xFFF5B4, a) : tint(0xFFAA28, a),
                    k < 0.5 ? tint(0xFF7814, a * 0.7) : tint(0xDC3214, a * 0.6),
                    tint(0x78140A, 0),
                }, new float[] {0, 0.5f, 1});
                c.begin();
                c.circle(0, 0, r);
                c.fill();
            } else if (q.kind == HEART) {
                c.alpha(k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.6) / 0.4));
                c.rotate(Math.sin(q.rot) * 0.3);
                c.color(q.col);
                heart(c, q.size * (0.7 + Math.min(1, k * 4) * 0.3));
            } else {
                c.alpha(1 - Math.max(0, (k - 0.7) / 0.3));
                c.rotate(q.rot);
                c.color(q.col);
                c.rect(-q.size / 2, -q.size / 4, q.size, q.size / 2);
            }
            c.restore();
        }
        parts = keep;
        return true;
    }

    private static void heart(Pen c, double s) {
        c.begin();
        c.move(0, s * 0.35);
        c.curve(-s * 0.9, -s * 0.25, -s * 0.45, -s * 0.95, 0, -s * 0.45);
        c.curve(s * 0.45, -s * 0.95, s * 0.9, -s * 0.25, 0, s * 0.35);
        c.fill();
    }

    private double x(int i) {
        return p[2 * i];
    }

    private double y(int i) {
        return p[2 * i + 1];
    }

    private double dist(int a, int b) {
        return Math.hypot(x(a) - x(b), y(a) - y(b));
    }

    /**
     * The lenses the shader applies (centre x, centre y, radius, strength; three of them), in picture
     * units (height = 1): what makes big eyes and the big head. Null when the effect has none.
     */
    static float[] lenses(String id, double[] pts, double w, double h) {
        boolean eyes = "bigEyes".equals(id);
        if (!eyes && !"bigHead".equals(id)) return null;
        float[] out = new float[12];
        FaceArt f = new FaceArt(() -> 0);
        f.p = pts;
        if (eyes) {
            double eyeW = f.dist(EYE_OUT_L, EYE_IN_L);
            int[][] of = {{EYE_UP_L, EYE_LOW_L}, {EYE_UP_R, EYE_LOW_R}};
            for (int i = 0; i < 2; i++) {
                out[i * 4] = (float) ((f.x(of[i][0]) + f.x(of[i][1])) / 2 / w);
                out[i * 4 + 1] = (float) ((f.y(of[i][0]) + f.y(of[i][1])) / 2 / h);
                out[i * 4 + 2] = (float) (eyeW * 2.1 / h);
                out[i * 4 + 3] = 0.5f;
            }
        } else {
            double tall = f.dist(TOP, CHIN);
            out[0] = (float) ((f.x(TOP) + f.x(CHIN)) / 2 / w);
            out[1] = (float) (((f.y(TOP) + f.y(CHIN)) / 2 - tall * 0.05) / h);
            out[2] = (float) (tall / h);
            out[3] = 0.34f;
        }
        return out;
    }

    private static void at(Pen c, double x, double y, double rot, Runnable draw) {
        c.save();
        c.translate(x, y);
        c.rotate(rot);
        draw.run();
        c.restore();
    }

    private static final int[] FLAG = {0xFFF77F00, 0xFFF5F5F0, 0xFF009E60};
    private static final int[] PARTY = {0xFFFFD23F, 0xFF3BCEAC, 0xFFEE4266, 0xFF540D6E, 0xFF0EAD69};
    private static final int[] HEARTS = {0xFFFF2E63, 0xFFFF6F91, 0xFFFF9AB3, 0xFFE0245E};
    private static final float[] TWO = {0, 1};

    /** Draws one face effect over the picture, at time `t` (seconds). `pts`: MESH order, in pixels. */
    void draw(Pen c, String id, double[] pts, double t, Expr ex) {
        p = pts;
        final double w = dist(L, R);
        if (w < 20) return;
        final double roll = Math.atan2(y(EYE_OUT_R) - y(EYE_OUT_L), x(EYE_OUT_R) - x(EYE_OUT_L));
        final double eLx = (x(EYE_UP_L) + x(EYE_LOW_L)) / 2, eLy = (y(EYE_UP_L) + y(EYE_LOW_L)) / 2;
        final double eRx = (x(EYE_UP_R) + x(EYE_LOW_R)) / 2, eRy = (y(EYE_UP_R) + y(EYE_LOW_R)) / 2;
        final double eyeW = dist(EYE_OUT_L, EYE_IN_L);
        final double topX = x(TOP), topY = y(TOP), noseX = x(NOSE), noseY = y(NOSE);
        final double mouthOpen = dist(LIP_UP, LIP_LOW) / w;
        // Mouth open: from the expression model when it answers, else from the lips' gap.
        final double jaw = Math.max(ex.jaw, Math.min(1, Math.max(0, (mouthOpen - 0.04) * 8)));
        final double[][] eyes = {{eLx, eLy}, {eRx, eRy}};
        final double[][] cheeks = {
            {(x(CHEEK_L1) + x(CHEEK_L2)) / 2, (y(CHEEK_L1) + y(CHEEK_L2)) / 2},
            {(x(CHEEK_R1) + x(CHEEK_R2)) / 2, (y(CHEEK_R1) + y(CHEEK_R2)) / 2},
        };

        switch (id) {
            case "puppy": {
                // Floppy ears hanging from the top of the head, swaying a little.
                for (int s = -1; s <= 1; s += 2) {
                    final int side = s;
                    at(c, topX, topY, roll, () -> {
                        c.translate(side * w * 0.36, w * 0.04);
                        c.rotate(side * (0.18 + Math.sin(t * 2.6 + side) * 0.05));
                        double l2 = w * 0.5, w2 = w * 0.26;
                        c.linear(0, 0, 0, l2, new int[] {0xFF9A6435, 0xFF5C3519}, TWO);
                        c.begin();
                        c.move(-side * w2 * 0.25, -w * 0.02);
                        c.curve(side * w2 * 0.9, -w * 0.06, side * w2 * 1.25, l2 * 0.55, side * w2 * 0.7, l2);
                        c.curve(side * w2 * 0.35, l2 * 1.08, -side * w2 * 0.1, l2 * 0.8, -side * w2 * 0.15, l2 * 0.45);
                        c.close();
                        c.fill();
                        c.linear(0, 0, 0, l2, new int[] {0xFFC48A5A, 0xFF8A5532}, TWO);
                        c.begin();
                        c.move(side * w2 * 0.12, l2 * 0.12);
                        c.curve(side * w2 * 0.7, l2 * 0.12, side * w2 * 0.85, l2 * 0.6, side * w2 * 0.6, l2 * 0.85);
                        c.curve(side * w2 * 0.35, l2 * 0.9, side * w2 * 0.1, l2 * 0.6, side * w2 * 0.12, l2 * 0.12);
                        c.fill();
                    });
                }
                at(c, noseX, noseY, roll, () -> {
                    c.color(0xFFA8744A);
                    c.begin();
                    c.oval(0, w * 0.04, w * 0.16, w * 0.11, 0);
                    c.fill();
                    c.color(0xFF1C1210);
                    c.begin();
                    c.oval(0, -w * 0.005, w * 0.07, w * 0.045, 0);
                    c.fill();
                    c.color(0x70FFFFFF);
                    c.begin();
                    c.oval(-w * 0.02, -w * 0.02, w * 0.02, w * 0.01, 0);
                    c.fill();
                });
                if (mouthOpen > 0.06) tongue(c, w, roll, w * Math.min(0.32, mouthOpen * 2.6));
                break;
            }
            case "tongue":
                tongue(c, w, roll, w * (mouthOpen > 0.05 ? Math.min(0.38, 0.14 + mouthOpen * 2.4) : 0.1));
                break;
            case "hearts": {
                double pulse = 1 + Math.sin(t * 6) * 0.08;
                c.color(0xFFFF2E63);
                for (double[] e : eyes) at(c, e[0], e[1], roll, () -> heart(c, eyeW * 1.35 * pulse));
                c.color(0xCCFF6F91);
                for (int i = 0; i < 5; i++) {
                    double a = t * 0.8 + (i * Math.PI * 2) / 5;
                    at(c, topX + Math.cos(a) * w * 0.62, topY + w * 0.1 + Math.sin(a) * w * 0.25, 0, () -> heart(c, w * 0.08));
                }
                // A smile sends hearts flying up from the cheeks.
                if (ex.smile > 0.4 && random.getAsDouble() < 0.25 + ex.smile * 0.4) {
                    double[] q = random.getAsDouble() < 0.5 ? cheeks[0] : cheeks[1];
                    double vx = rnd(-0.3, 0.3) * w, vy = -rnd(0.9, 1.5) * w, life = rnd(1.4, 2.1), size = w * rnd(0.07, 0.12), rot = rnd(0, 6);
                    add(HEART, q[0], q[1], vx, vy, life, size, rot, 0, HEARTS[(int) Math.floor(random.getAsDouble() * 4)]);
                }
                break;
            }
            case "shades":
                at(c, (eLx + eRx) / 2, (eLy + eRy) / 2, roll, () -> {
                    double d = Math.hypot(eLx - eRx, eLy - eRy);
                    double lw = eyeW * 1.55, lh = eyeW * 1.05, line = w * 0.014;
                    for (int side = -1; side <= 1; side += 2) {
                        c.linear(0, -lh, 0, lh, new int[] {0xFF2A2F38, 0xFF05070A}, TWO);
                        c.begin();
                        c.round(side * d / 2 - lw / 2, -lh / 2, lw, lh, lh * 0.45);
                        c.fill();
                        c.stroke(0xFFC9A227, line);
                        c.color(0x33FFFFFF);
                        c.begin();
                        c.oval(side * d / 2 - lw * 0.2, -lh * 0.15, lw * 0.12, lh * 0.08, -0.5);
                        c.fill();
                    }
                    c.begin();
                    c.move(-d / 2 + lw / 2, -lh * 0.15);
                    c.quad(0, -lh * 0.4, d / 2 - lw / 2, -lh * 0.15);
                    c.stroke(0xFFC9A227, line);
                });
                break;
            case "crown":
                at(c, topX, topY, roll, () -> {
                    double cw = w * 0.78, ch = w * 0.34, y0 = -w * 0.06;
                    c.linear(0, y0 - ch, 0, y0, new int[] {0xFFFFE27A, 0xFFD39B14}, TWO);
                    c.begin();
                    c.move(-cw / 2, y0);
                    int peaks = 5;
                    for (int i = 0; i <= peaks * 2; i++) c.line(-cw / 2 + (cw * i) / (peaks * 2), i % 2 == 0 ? y0 - ch : y0 - ch * 0.45);
                    c.line(cw / 2, y0);
                    c.close();
                    c.fill();
                    c.stroke(0xFF9C6B00, w * 0.012);
                    int[] jewels = {0xFFE63946, 0xFF2A9D8F, 0xFFE63946};
                    for (int i = 0; i < 3; i++) {
                        c.color(jewels[i]);
                        c.begin();
                        c.circle(-cw / 4 + (i * cw) / 4, y0 - ch * 0.2, w * 0.032);
                        c.fill();
                    }
                });
                break;
            case "civ":
                for (double[] q : cheeks) {
                    at(c, q[0], q[1], roll, () -> {
                        double sw = w * 0.045;
                        int[] cols = {0xFFF77F00, 0xFFF7F7F2, 0xFF009E60};
                        c.alpha(0.88);
                        for (int i = 0; i < 3; i++) {
                            c.color(cols[i]);
                            c.begin();
                            c.round((i - 1.5) * sw, -w * 0.08, sw, w * 0.16, sw * 0.3);
                            c.fill();
                        }
                    });
                }
                break;
            case "tears":
                for (double[] e : eyes) {
                    for (int i = 0; i < 3; i++) {
                        double ph = (t * 0.9 + i / 3.0) % 1;
                        at(c, e[0], e[1], roll, () -> {
                            c.color(tint(0x5AAAFF, 0.9 - ph * 0.6));
                            double y = eyeW * 0.6 + ph * w * 0.55, r = eyeW * (0.22 - ph * 0.05);
                            c.begin();
                            c.move(0, y - r * 1.8);
                            c.quad(r * 1.1, y, 0, y + r);
                            c.quad(-r * 1.1, y, 0, y - r * 1.8);
                            c.fill();
                        });
                    }
                }
                break;
            case "party": {
                at(c, topX, topY, roll, () -> {
                    c.rotate(-0.25);
                    double hh = w * 0.55;
                    c.linear(-w * 0.2, 0, w * 0.2, 0, new int[] {0xFF7B2FF7, 0xFFF107A3}, TWO);
                    c.begin();
                    c.move(-w * 0.2, -w * 0.02);
                    c.line(0, -w * 0.02 - hh);
                    c.line(w * 0.2, -w * 0.02);
                    c.close();
                    c.fill();
                    c.color(0xFFFFD23F);
                    c.begin();
                    c.circle(0, -w * 0.02 - hh, w * 0.05);
                    c.fill();
                });
                for (int i = 0; i < 18; i++) {
                    double ph = (t * 0.35 + i / 18.0) % 1;
                    c.save();
                    c.translate(topX + Math.sin(i * 12.9) * w * 0.9, topY - w * 0.4 + ph * w * 1.9);
                    c.rotate(t * 3 + i);
                    c.color(PARTY[i % PARTY.length]);
                    c.rect(-w * 0.018, -w * 0.008, w * 0.036, w * 0.016);
                    c.restore();
                }
                // Eyebrows up (surprise) or a shout: a burst of confetti.
                if (ex.brows > 0.45 || jaw > 0.55) {
                    for (int i = 0; i < 4; i++) {
                        double a = rnd(-Math.PI * 0.9, -Math.PI * 0.1), sp = rnd(1.2, 2.4) * w;
                        double life = rnd(1.4, 2.2), size = w * rnd(0.04, 0.07), rot = rnd(0, 6), vr = rnd(-9, 9);
                        add(CONFETTI, topX, topY - w * 0.3, Math.cos(a) * sp, Math.sin(a) * sp, life, size, rot, vr, PARTY[(int) Math.floor(random.getAsDouble() * PARTY.length)]);
                    }
                }
                break;
            }
            case "dragon": {
                // Little horns, and fire when the mouth opens.
                for (int s = -1; s <= 1; s += 2) {
                    final int side = s;
                    at(c, topX, topY, roll, () -> {
                        c.translate(side * w * 0.26, -w * 0.02);
                        c.rotate(side * 0.35);
                        c.scale(1.5, 1.5);
                        c.linear(0, 0, 0, -w * 0.3, new int[] {0xFF2F7D32, 0xFFC9E265}, TWO);
                        c.begin();
                        c.move(-w * 0.07, 0);
                        c.quad(-w * 0.02, -w * 0.2, side * w * 0.06, -w * 0.32);
                        c.quad(w * 0.03, -w * 0.14, w * 0.07, 0);
                        c.close();
                        c.fill();
                    });
                }
                if (jaw > 0.22) {
                    double mx = (x(LIP_UP) + x(LIP_LOW)) / 2, my = (y(LIP_UP) + y(LIP_LOW)) / 2;
                    // Out of the mouth, towards the camera's bottom and sideways with the head.
                    double dir = Math.atan2(my - noseY, mx - noseX);
                    int n = 4 + (int) Math.round(jaw * 5);
                    for (int i = 0; i < n; i++) {
                        double a = dir + rnd(-0.45, 0.45), sp = w * rnd(1.6, 2.8) * (0.6 + jaw);
                        double fx = mx + rnd(-0.03, 0.03) * w, life = rnd(0.5, 0.85), size = w * rnd(0.08, 0.13);
                        add(FIRE, fx, my, Math.cos(a) * sp, Math.sin(a) * sp, life, size, 0, 0, 0);
                    }
                }
                break;
            }
            case "sash":
                sash(c, w, roll, t);
                break;
            case "moustache":
                at(c, (noseX + x(MOUTH_TOP)) / 2, (noseY + y(MOUTH_TOP)) / 2, roll, () -> {
                    double mw = w * 0.32;
                    c.color(0xFF24160F);
                    c.begin();
                    c.move(0, -mw * 0.08);
                    c.curve(mw * 0.25, -mw * 0.25, mw * 0.5, -mw * 0.05, mw * 0.62, -mw * 0.2);
                    c.curve(mw * 0.55, mw * 0.12, mw * 0.25, mw * 0.18, 0, mw * 0.06);
                    c.curve(-mw * 0.25, mw * 0.18, -mw * 0.55, mw * 0.12, -mw * 0.62, -mw * 0.2);
                    c.curve(-mw * 0.5, -mw * 0.05, -mw * 0.25, -mw * 0.25, 0, -mw * 0.08);
                    c.fill();
                });
                break;
            case "blush":
                for (double[] q : cheeks) {
                    c.radial(q[0], q[1], w * 0.13, new int[] {tint(0xFF698C, 0.55), tint(0xFF698C, 0)}, TWO);
                    c.begin();
                    c.circle(q[0], q[1], w * 0.13);
                    c.fill();
                }
                c.color(0xFFFFF6C2);
                for (int i = 0; i < 6; i++) {
                    double tw = (Math.sin(t * 4 + i * 1.7) + 1) / 2, s = w * 0.035 * (0.4 + tw);
                    at(c, topX + Math.cos(i * 1.05) * w * 0.6, topY + w * 0.15 + Math.sin(i * 1.05) * w * 0.45, 0, () -> {
                        c.begin();
                        c.move(0, -s);
                        c.line(s * 0.25, -s * 0.25);
                        c.line(s, 0);
                        c.line(s * 0.25, s * 0.25);
                        c.line(0, s);
                        c.line(-s * 0.25, s * 0.25);
                        c.line(-s, 0);
                        c.line(-s * 0.25, -s * 0.25);
                        c.close();
                        c.fill();
                    });
                }
                break;
            default:
                break;
        }
    }

    private void tongue(Pen c, double w, double roll, double len) {
        at(c, x(LIP_LOW), y(LIP_LOW), roll, () -> {
            double tw = w * 0.17, line = w * 0.012;
            c.color(0xFFE8576E);
            c.begin();
            c.move(-tw / 2, 0);
            c.line(-tw / 2, len);
            c.quad(0, len + tw * 0.9, tw / 2, len);
            c.line(tw / 2, 0);
            c.close();
            c.fill();
            c.stroke(0xFFB8324A, line);
            c.begin();
            c.move(0, len * 0.15);
            c.line(0, len * 0.85);
            c.stroke(0xFFB8324A, line);
        });
    }

    /** A mayor's sash in the national colours, across the chest, with a gold rosette. */
    private void sash(Pen c, double w, double roll, double t) {
        double dx = -Math.sin(roll), dy = Math.cos(roll);
        double ax = x(CHIN) + dx * w * 0.3 - dy * w * 1.45, ay = y(CHIN) + dy * w * 0.3 + dx * w * 1.45;
        double bx = x(CHIN) + dx * w * 2.35 + dy * w * 1.2, by = y(CHIN) + dy * w * 2.35 - dx * w * 1.2;
        double len = Math.hypot(ax - bx, ay - by), bw = w * 0.34;
        c.save();
        c.translate(ax, ay);
        c.rotate(Math.atan2(by - ay, bx - ax));
        for (int i = 0; i < 3; i++) {
            c.color(FLAG[i]);
            c.rect(0, -bw / 2 + (i * bw) / 3, len, bw / 3 + 0.5);
        }
        c.color(tint(0, 0.18));
        c.rect(0, bw / 2 - bw * 0.06, len, bw * 0.06);
        // A shine that runs along the sash.
        double sx = ((t * 0.35) % 1) * len * 1.4 - len * 0.2;
        c.linear(sx - w * 0.2, 0, sx + w * 0.2, 0, new int[] {tint(0xFFFFFF, 0), tint(0xFFFFFF, 0.35), tint(0xFFFFFF, 0)}, new float[] {0, 0.5f, 1});
        c.rect(0, -bw / 2, len, bw);
        c.restore();
        c.save();
        c.translate(x(CHIN) + dx * w * 1.45, y(CHIN) + dy * w * 1.45);
        for (int i = 0; i < 12; i++) {
            c.rotate(Math.PI / 6);
            c.color(i % 2 != 0 ? 0xFFE2B23A : 0xFFF7D774);
            c.begin();
            c.oval(0, -w * 0.09, w * 0.035, w * 0.07, 0);
            c.fill();
        }
        c.color(0xFFC8941F);
        c.begin();
        c.circle(0, 0, w * 0.07);
        c.fill();
        c.color(0xFFF7D774);
        c.begin();
        c.circle(0, 0, w * 0.045);
        c.fill();
        c.restore();
    }
}
