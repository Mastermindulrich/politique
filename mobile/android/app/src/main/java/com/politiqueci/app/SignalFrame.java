package com.politiqueci.app;

import org.json.JSONObject;

/**
 * Reads one frame of the Supabase Realtime (Phoenix) socket for {@link RealtimeSignal}. Pure Java with
 * no Android class, so app/src/test runs it on the build machine against real frames
 * (SignalFrameTest). Same rules as mobile/ios/App/App/RealtimeSignal.swift.
 *
 * A broadcast from the other phone arrives as
 * {topic:"realtime:call-<id>", event:"broadcast", payload:{type:"broadcast", event:"sig", payload:{...}}}:
 * the outer event is always "broadcast", the inner one is the channel's own ("sig" or "g").
 */
final class SignalFrame {
    static final String JOINED = "joined";
    static final String JOIN_ERROR = "join-error";
    static final String DROPPED = "dropped";
    static final String SIGNAL = "signal";

    private SignalFrame() {}

    /** What the frame means for this channel, or null when it is not for us. */
    static String kind(JSONObject frame, String topic, String joinRef, String channelEvent) {
        if (frame == null) return null;
        String frameEvent = frame.optString("event");
        if ("phx_reply".equals(frameEvent) && joinRef != null && joinRef.equals(frame.optString("ref"))) {
            JSONObject p = frame.optJSONObject("payload");
            return p != null && "ok".equals(p.optString("status")) ? JOINED : JOIN_ERROR;
        }
        if (!topic.equals(frame.optString("topic"))) return null;
        if ("phx_error".equals(frameEvent) || "phx_close".equals(frameEvent)) return DROPPED;
        return signal(frame, topic, channelEvent) != null ? SIGNAL : null;
    }

    /** The other phone's message ({k, f, t, u, d}) carried by a broadcast frame, or null. */
    static JSONObject signal(JSONObject frame, String topic, String channelEvent) {
        if (frame == null || !"broadcast".equals(frame.optString("event")) || !topic.equals(frame.optString("topic"))) return null;
        JSONObject p = frame.optJSONObject("payload");
        if (p == null || !channelEvent.equals(p.optString("event"))) return null;
        return p.optJSONObject("payload");
    }
}
