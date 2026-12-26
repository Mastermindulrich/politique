package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

/** What the home-screen widgets still show on a phone that has been days without a connection. */
public class WidgetRulesTest {
    private static final long HOUR = 60 * 60 * 1000L;
    private static final long DAY = 24 * HOUR;
    /** 2026-12-26 13:00 UTC, a Saturday. */
    private static final long NOW = 1798290000000L;

    @Test
    public void daysAreThoseOfTheSite() {
        assertEquals("2026-12-26", WidgetRules.today(NOW));
        assertEquals("2026-12-27", WidgetRules.today(NOW + 11 * HOUR));
        assertEquals("1970-01-01", WidgetRules.today(0));
        assertEquals("2028-02-29", WidgetRules.today(1835438400000L));
        assertEquals("2028-03-01", WidgetRules.today(1835438400000L + DAY));
    }

    @Test
    public void lastWeeksPharmacyLeavesTheWidget() throws Exception {
        JSONObject d = new JSONObject("{\"pharmacies\":[{\"name\":\"A\",\"until\":\"2026-12-25\"},{\"name\":\"B\",\"until\":\"2026-12-26\"}]}");
        WidgetData.current(d, NOW - DAY, NOW);
        assertEquals(1, d.getJSONArray("pharmacies").length());
        assertEquals("B", d.getJSONArray("pharmacies").getJSONObject(0).getString("name"));
        assertFalse(d.has("pharmaciesOver"));
        WidgetData.current(d, NOW - DAY, NOW + DAY);
        assertEquals(0, d.getJSONArray("pharmacies").length());
        assertTrue("says the week is over, not that the list is late", d.getBoolean("pharmaciesOver"));
        // Nothing sent is another case: the list of the week is not published.
        assertFalse(WidgetData.current(new JSONObject("{\"pharmacies\":[]}"), NOW, NOW).has("pharmaciesOver"));
    }

    @Test
    public void aFinishedAlertLeavesTheWidget() throws Exception {
        JSONObject d = new JSONObject("{\"alerts\":[{\"title\":\"over\",\"ends\":\"2026-12-26T12:59:00+00:00\"},"
            + "{\"title\":\"on\",\"ends\":\"2026-12-26T13:01:00.123456+00:00\"},{\"title\":\"no end\",\"ends\":null},{\"title\":\"older site\"}]}");
        WidgetData.current(d, NOW, NOW);
        assertEquals(3, d.getJSONArray("alerts").length());
        assertEquals("on", d.getJSONArray("alerts").getJSONObject(0).getString("title"));
    }

    @Test
    public void daysLeftGoOnCountingWithoutAConnection() throws Exception {
        assertEquals(23, WidgetRules.daysLeft(23, NOW, NOW + 10 * HOUR));
        assertEquals("a new day, not 24 hours", 22, WidgetRules.daysLeft(23, NOW, NOW + 11 * HOUR));
        assertEquals(-2, WidgetRules.daysLeft(1, NOW, NOW + 3 * DAY));
        assertEquals("a phone whose clock went back", 23, WidgetRules.daysLeft(23, NOW, NOW - 5 * DAY));
        JSONObject d = new JSONObject("{\"reminder\":{\"label\":\"Passeport\",\"days\":3}}");
        assertEquals(1, WidgetData.current(d, NOW - 2 * DAY, NOW).getJSONObject("reminder").getInt("days"));
    }

    @Test
    public void oldNewsSaysSo() {
        assertFalse(WidgetRules.old(NOW - HOUR, NOW));
        assertTrue(WidgetRules.old(NOW - 7 * HOUR, NOW));
        assertFalse("never answered", WidgetRules.old(0, NOW));
    }

    @Test
    public void linesFollowTheSizeAndTheText() {
        assertEquals(2, WidgetRules.lines(150, 64, 42, 1f, 4));
        assertEquals(1, WidgetRules.lines(150, 64, 42, 1.3f, 4));
        assertEquals(4, WidgetRules.lines(400, 64, 42, 1f, 4));
        assertEquals(0, WidgetRules.lines(40, 64, 42, 1f, 4));
    }
}
