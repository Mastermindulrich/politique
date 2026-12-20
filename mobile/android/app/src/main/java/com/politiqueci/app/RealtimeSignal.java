package com.politiqueci.app;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import java.util.ArrayDeque;
import java.util.concurrent.TimeUnit;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The call's signalling, spoken by the app itself (the page's engine uses supabase-js for the same):
 * Supabase Realtime broadcast, event "sig", on the public channel call-<callId>, payload {k, f, t, u, d}
 * (lib/call-session.ts). Phoenix channel protocol over a websocket (JSON, vsn 1.0.0). Same as
 * mobile/ios/App/App/RealtimeSignal.swift. Everything runs on the main thread.
 */
final class RealtimeSignal {
    interface Listener {
        void onMessage(JSONObject sig);
        void onJoined();
        void onState(String state);
    }

    private static OkHttpClient client;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final String url;
    private final String topic;
    /** Broadcast event: "sig" for 1:1 calls, "g" for group calls (lib/group-call.ts). */
    private final String event;
    private final String anonKey;
    private final Listener listener;
    private final ArrayDeque<JSONObject> queue = new ArrayDeque<>();
    private WebSocket socket;
    private int ref;
    private String joinRef;
    private boolean joined;
    private boolean closed;
    private int retries;
    private final Runnable beat = new Runnable() {
        @Override
        public void run() {
            if (closed || socket == null) return;
            try {
                push(new JSONObject().put("topic", "phoenix").put("event", "heartbeat").put("payload", new JSONObject()).put("ref", nextRef()));
            } catch (Exception ignored) {
                // never thrown for these values
            }
            main.postDelayed(this, 25_000);
        }
    };

    RealtimeSignal(String realtimeUrl, String anonKey, String channel, Listener listener) {
        this(realtimeUrl, anonKey, channel, "sig", listener);
    }

    RealtimeSignal(String realtimeUrl, String anonKey, String channel, String event, Listener listener) {
        Uri base = Uri.parse(realtimeUrl);
        String scheme = "http".equals(base.getScheme()) ? "ws" : "wss";
        this.url = new Uri.Builder().scheme(scheme).encodedAuthority(base.getEncodedAuthority()).path("/realtime/v1/websocket")
            .appendQueryParameter("apikey", anonKey).appendQueryParameter("vsn", "1.0.0").build().toString();
        this.topic = "realtime:" + channel;
        this.event = event;
        this.anonKey = anonKey;
        this.listener = listener;
    }

    private static synchronized OkHttpClient client() {
        if (client == null) client = new OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).connectTimeout(10, TimeUnit.SECONDS).build();
        return client;
    }

    void connect() {
        if (closed) return;
        joined = false;
        final WebSocket[] mine = new WebSocket[1];
        mine[0] = client().newWebSocket(new Request.Builder().url(url).build(), new WebSocketListener() {
            @Override
            public void onMessage(WebSocket ws, String text) {
                main.post(() -> {
                    if (ws != socket) return;
                    try {
                        handle(new JSONObject(text));
                    } catch (Exception ignored) {
                        // not JSON: ignore
                    }
                });
            }

            @Override
            public void onFailure(WebSocket ws, Throwable t, Response r) {
                main.post(() -> {
                    if (ws == socket) dropped();
                });
            }

            @Override
            public void onClosed(WebSocket ws, int code, String reason) {
                main.post(() -> {
                    if (ws == socket) dropped();
                });
            }
        });
        socket = mine[0];
        join();
    }

    void close() {
        closed = true;
        main.removeCallbacks(beat);
        WebSocket ws = socket;
        if (ws != null && joined) {
            try {
                push(new JSONObject().put("topic", topic).put("event", "phx_leave").put("payload", new JSONObject()));
            } catch (Exception ignored) {
                // never thrown
            }
        }
        socket = null;
        if (ws != null) main.postDelayed(() -> ws.close(1000, "bye"), 400);
    }

    /** Sends one signalling message ({k, f, t?, u, d?}) to the other phone. */
    void send(JSONObject sig) {
        try {
            JSONObject msg = new JSONObject().put("topic", topic).put("event", "broadcast")
                .put("payload", new JSONObject().put("type", "broadcast").put("event", event).put("payload", sig));
            if (joined) push(msg);
            else {
                queue.add(msg);
                if (queue.size() > 200) queue.removeFirst();
            }
        } catch (Exception ignored) {
            // never thrown for these values
        }
    }

    private String nextRef() {
        return String.valueOf(++ref);
    }

    private void join() {
        String r = nextRef();
        joinRef = r;
        try {
            JSONObject config = new JSONObject()
                .put("broadcast", new JSONObject().put("self", false).put("ack", false))
                .put("presence", new JSONObject().put("key", ""))
                .put("postgres_changes", new JSONArray())
                .put("private", false);
            JSONObject payload = new JSONObject().put("config", config);
            // Legacy anon keys are JWTs and go along as the token; sb_publishable_ keys are not tokens.
            if (anonKey.startsWith("eyJ")) payload.put("access_token", anonKey);
            push(new JSONObject().put("topic", topic).put("event", "phx_join").put("payload", payload).put("ref", r).put("join_ref", r));
        } catch (Exception ignored) {
            // never thrown
        }
        main.removeCallbacks(beat);
        main.postDelayed(beat, 25_000);
    }

    private void push(JSONObject m) {
        try {
            if (!m.has("ref")) m.put("ref", nextRef());
            if (!m.has("join_ref") && joinRef != null && topic.equals(m.optString("topic"))) m.put("join_ref", joinRef);
        } catch (Exception ignored) {
            // never thrown
        }
        WebSocket ws = socket;
        if (ws != null) ws.send(m.toString());
    }

    private void handle(JSONObject m) {
        String event = m.optString("event");
        if ("phx_reply".equals(event) && joinRef != null && joinRef.equals(m.optString("ref"))) {
            JSONObject p = m.optJSONObject("payload");
            if (p != null && "ok".equals(p.optString("status"))) {
                joined = true;
                retries = 0;
                listener.onState("joined");
                while (!queue.isEmpty()) push(queue.removeFirst());
                listener.onJoined();
            } else {
                listener.onState("join-error");
                dropped();
            }
            return;
        }
        if (("phx_error".equals(event) || "phx_close".equals(event)) && topic.equals(m.optString("topic"))) {
            dropped();
            return;
        }
        if (!"broadcast".equals(event) || !topic.equals(m.optString("topic"))) return;
        JSONObject p = m.optJSONObject("payload");
        if (p == null || !event.equals(p.optString("event"))) return;
        JSONObject sig = p.optJSONObject("payload");
        if (sig != null) listener.onMessage(sig);
    }

    private void dropped() {
        if (closed) return;
        joined = false;
        main.removeCallbacks(beat);
        WebSocket ws = socket;
        socket = null;
        if (ws != null) ws.cancel();
        listener.onState("reconnecting");
        long delay = retries < 4 ? (1L << retries) * 1000 : 10_000;
        retries++;
        main.postDelayed(this::connect, delay);
    }
}
