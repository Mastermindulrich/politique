package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** What happens to a chosen video before it is sent (VideoRules). */
public class VideoRulesTest {
    private static final long MB = 1024 * 1024;
    private static final long MAX = 50 * MB;

    @Test
    public void aMinuteIn1080pGoesOutIn720p() {
        VideoRules r = VideoRules.of(130 * MB, 60_000, 1080, 1920, true, MAX);
        assertEquals(VideoRules.LIGHTEN, r.action);
        assertEquals(720, r.side);
        assertEquals(2_500_000, r.bitrate);
    }

    @Test
    public void whateverIsAskedFitsThePage() {
        for (int s = 5; s < 700; s += 5) {
            VideoRules r = VideoRules.of(s * 2 * MB, s * 1000L, 3840, 2160, false, MAX);
            if (r.action == VideoRules.LIGHTEN) assertTrue(s + " s", (r.bitrate + VideoRules.SOUND_BITRATE) / 8L * s < MAX);
            else assertEquals(s + " s", s * 2 * MB > MAX ? VideoRules.TOO_LARGE : VideoRules.COPY, r.action);
        }
    }

    @Test
    public void aLongOneGetsASmallerPictureAndAVeryLongOneIsRefused() {
        VideoRules four = VideoRules.of(500 * MB, 240_000, 1920, 1080, true, MAX);
        assertEquals(480, four.side);
        assertTrue(four.bitrate >= 1_000_000 && four.bitrate < 1_500_000);
        assertEquals(VideoRules.TOO_LARGE, VideoRules.of(2000 * MB, 1_200_000, 1920, 1080, true, MAX).action);
    }

    @Test
    public void aLightOneKeepsItsPicture() {
        // Received on WhatsApp: 720p or less, about 1 to 2 Mb/s.
        assertEquals(VideoRules.REWRAP, VideoRules.of(8 * MB, 40_000, 848, 480, true, MAX).action);
        // Light, but in a format some phones do not play.
        VideoRules hevc = VideoRules.of(8 * MB, 40_000, 1280, 720, false, MAX);
        assertEquals(VideoRules.LIGHTEN, hevc.action);
        assertEquals(720, hevc.side);
    }

    @Test
    public void neverLargerNorHeavierThanTheOriginal() {
        VideoRules r = VideoRules.of(30 * MB, 40_000, 640, 361, true, MAX);
        assertEquals(360, r.side);
        assertTrue(VideoRules.of(4 * MB, 40_000, 1280, 720, false, MAX).bitrate <= 4 * MB * 8 / 40);
    }

    @Test
    public void nothingKnownNothingTouched() {
        assertEquals(VideoRules.COPY, VideoRules.of(5 * MB, 0, 1280, 720, true, MAX).action);
        assertEquals(VideoRules.COPY, VideoRules.of(5 * MB, 1000, 0, 0, true, MAX).action);
        assertEquals(VideoRules.LIGHTEN, VideoRules.of(0, 10_000, 1280, 720, true, MAX).action);
    }

    @Test
    public void theOriginalGoesWhenTheWorkBroughtNothing() {
        VideoRules r = VideoRules.of(20 * MB, 40_000, 1920, 1080, true, MAX);
        assertTrue(r.keep(10 * MB, 20 * MB, MAX));
        assertFalse(r.keep(21 * MB, 20 * MB, MAX));
        assertFalse(r.keep(0, 20 * MB, MAX));
        assertFalse(r.keep(51 * MB, 90 * MB, MAX));
    }
}
