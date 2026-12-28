package com.politiqueci.app;

/**
 * How a chosen video is made ready before it is sent (VideoLight does the work). A phone films at
 * 1080p or 4K, 15 to 50 Mb/s: a minute is 100 MB and more, minutes of upload on 4G and over what
 * the site accepts. WhatsApp and X both send 720p. No Android class here: tested on the build
 * machine (VideoRulesTest).
 */
final class VideoRules {
    /** Leave the file as it is: nothing is known about it. */
    static final int COPY = 0;
    /** Same picture and sound, in a clean file: no place, and readable before it is all downloaded. */
    static final int REWRAP = 1;
    /** Smaller picture, fewer bits. */
    static final int LIGHTEN = 2;
    /** Too long to fit, even small. */
    static final int TOO_LARGE = 3;

    static final int SIDE = 720;
    static final int SMALL_SIDE = 480;
    private static final long BITRATE = 2_500_000;
    /** Under this, 720p turns to blocks: 480p looks better. */
    private static final long BITRATE_720 = 1_500_000;
    /** Under this, even 480p is not worth watching. */
    private static final long BITRATE_LOWEST = 600_000;
    /** Already light: working on it again would cost time and picture for little. */
    private static final long LIGHT = 3_500_000;
    static final int SOUND_BITRATE = 128_000;

    final int action;
    /** The picture's shorter side, never larger than the original's. */
    final int side;
    final int bitrate;

    private VideoRules(int action, int side, int bitrate) {
        this.action = action;
        this.side = side;
        this.bitrate = bitrate;
    }

    /**
     * @param bytes the file's size (0: unknown), `max` the page's limit (0: none)
     * @param plain H.264, which every phone and browser plays (iPhones and new Androids film in HEVC)
     */
    static VideoRules of(long bytes, long durationMs, int width, int height, boolean plain, long max) {
        if (durationMs <= 0 || width <= 0 || height <= 0) return new VideoRules(COPY, 0, 0);
        int shorter = Math.min(width, height);
        long now = bytes > 0 ? bytes * 8_000 / durationMs : Long.MAX_VALUE;
        boolean fits = max <= 0 || (bytes > 0 && bytes <= max);
        if (plain && fits && shorter <= SIDE && now <= LIGHT) return new VideoRules(REWRAP, shorter, 0);
        long bitrate = Math.min(BITRATE, now);
        if (max > 0) {
            // 10% kept aside: an encoder may go over what it is asked.
            long room = max * 7_200 / durationMs - SOUND_BITRATE;
            if (room < BITRATE_LOWEST) return new VideoRules(fits ? COPY : TOO_LARGE, 0, 0);
            bitrate = Math.min(bitrate, room);
        }
        bitrate = Math.max(bitrate, BITRATE_LOWEST);
        int side = Math.min(shorter, bitrate < BITRATE_720 && shorter > SMALL_SIDE && now > BITRATE_720 ? SMALL_SIDE : SIDE);
        // Encoders want even sizes.
        return new VideoRules(LIGHTEN, side & ~1, (int) bitrate);
    }

    /** Whether the made file is sent, rather than the original. */
    boolean keep(long made, long original, long max) {
        if (made <= 0 || (max > 0 && made > max)) return false;
        return action == REWRAP || original <= 0 || made < original || (max > 0 && original > max);
    }
}
