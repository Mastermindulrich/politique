package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.json.JSONObject;
import org.junit.Test;

/**
 * Frames as Supabase Realtime sends them (Phoenix protocol, vsn 1.0.0), read the way RealtimeSignal
 * reads them. Runs on the build machine (./gradlew testDebugUnitTest in the "Mobile apps" workflow).
 */
public class SignalFrameTest {
    private static final String TOPIC = "realtime:call-42";

    private static JSONObject frame(String json) throws Exception {
        return new JSONObject(json);
    }

    private static JSONObject broadcast(String topic, String inner, String sig) throws Exception {
        return frame("{\"topic\":\"" + topic + "\",\"event\":\"broadcast\",\"ref\":null,"
            + "\"payload\":{\"type\":\"broadcast\",\"event\":\"" + inner + "\",\"payload\":" + sig + "}}");
    }

    @Test
    public void offerFromTheOtherPhoneReachesTheCall() throws Exception {
        JSONObject f = broadcast(TOPIC, "sig", "{\"k\":\"offer\",\"f\":\"a\",\"t\":\"b\",\"u\":\"x\",\"d\":{\"sdp\":\"v=0\"}}");
        assertEquals(SignalFrame.SIGNAL, SignalFrame.kind(f, TOPIC, "1", "sig"));
        JSONObject sig = SignalFrame.signal(f, TOPIC, "sig");
        assertNotNull(sig);
        assertEquals("offer", sig.getString("k"));
        assertEquals("v=0", sig.getJSONObject("d").getString("sdp"));
    }

    @Test
    public void groupCallsListenToTheirOwnEvent() throws Exception {
        String topic = "realtime:gcall-7";
        JSONObject g = broadcast(topic, "g", "{\"k\":\"hello\",\"f\":\"a\",\"u\":\"x\"}");
        assertNotNull(SignalFrame.signal(g, topic, "g"));
        assertNull(SignalFrame.signal(g, topic, "sig"));
        assertNull(SignalFrame.signal(broadcast(topic, "sig", "{\"k\":\"offer\"}"), topic, "g"));
    }

    @Test
    public void otherChannelsAndOtherEventsAreLeftAlone() throws Exception {
        assertNull(SignalFrame.kind(broadcast("realtime:call-43", "sig", "{\"k\":\"offer\"}"), TOPIC, "1", "sig"));
        assertNull(SignalFrame.kind(frame("{\"topic\":\"" + TOPIC + "\",\"event\":\"presence_state\",\"payload\":{}}"), TOPIC, "1", "sig"));
        assertNull(SignalFrame.kind(frame("{\"topic\":\"phoenix\",\"event\":\"phx_reply\",\"ref\":\"5\",\"payload\":{\"status\":\"ok\"}}"), TOPIC, "1", "sig"));
        assertNull(SignalFrame.signal(frame("{\"topic\":\"" + TOPIC + "\",\"event\":\"broadcast\",\"payload\":{\"event\":\"sig\"}}"), TOPIC, "sig"));
        assertNull(SignalFrame.kind(null, TOPIC, "1", "sig"));
    }

    @Test
    public void joinReplyAndErrors() throws Exception {
        assertEquals(SignalFrame.JOINED, SignalFrame.kind(
            frame("{\"topic\":\"" + TOPIC + "\",\"event\":\"phx_reply\",\"ref\":\"1\",\"payload\":{\"status\":\"ok\",\"response\":{}}}"), TOPIC, "1", "sig"));
        assertEquals(SignalFrame.JOIN_ERROR, SignalFrame.kind(
            frame("{\"topic\":\"" + TOPIC + "\",\"event\":\"phx_reply\",\"ref\":\"1\",\"payload\":{\"status\":\"error\",\"response\":{\"reason\":\"x\"}}}"), TOPIC, "1", "sig"));
        assertEquals(SignalFrame.DROPPED, SignalFrame.kind(frame("{\"topic\":\"" + TOPIC + "\",\"event\":\"phx_error\",\"payload\":{}}"), TOPIC, "1", "sig"));
        assertEquals(SignalFrame.DROPPED, SignalFrame.kind(frame("{\"topic\":\"" + TOPIC + "\",\"event\":\"phx_close\",\"payload\":{}}"), TOPIC, "1", "sig"));
    }
}
