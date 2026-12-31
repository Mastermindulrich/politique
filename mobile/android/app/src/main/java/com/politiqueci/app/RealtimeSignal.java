package com.politiqueci.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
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
    static final long JOIN_TIMEOUT_MS = 10_000;
    /** How long a goodbye may look for a way out; the other phone gives up by itself after 25 s. */
    static final long GOODBYE_MS = 20_000;
    /** Time for a message handed to an open socket to leave before the socket closes. */
    private static final long FLUSH_MS = 500;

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
    /** The call is over here: only the goodbye still has to leave (leave()). */
    private boolean leaving;
    private int retries;
    /** The next connect after a drop, kept so a new network can bring it forward. */
    private final Runnable reconnect = this::connect;
    /**
     * No answer to our join within 10 s (a socket that opened but never carried the reply, a server
     * that dropped it): start over, as supabase-js and every Phoenix client do (join timeout 10 s).
     * Without it the call waited forever with every signal held in the queue.
     */
    private final Runnable joinTimeout = this::joinTimedOut;
    private ConnectivityManager networks;
    private ConnectivityManager.NetworkCallback networkWatch;
    /** The phone's default network the last time Android told us; null before the first answer. */
    private Network network;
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

    /**
     * Follows the phone's default network (Wi-Fi to mobile data and back, a new cell link). A socket
     * stays tied to the network it was opened on: when that network goes away, the socket only finds
     * out once a ping goes unanswered (20 to 40 s of a call with no signals). WhatsApp and Signal
     * reconnect the moment the phone switches; so does this: a new default network replaces the
     * socket at once, and a reconnect that was waiting its turn (1, 2, 4, 8, 10 s) goes now.
     * Needs ACCESS_NETWORK_STATE (granted at install); on any failure the ping and the backoff stay.
     */
    void watchNetwork(Context ctx) {
        if (closed || networkWatch != null || ctx == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            ConnectivityManager.NetworkCallback cb = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network n) {
                    main.post(() -> networkChanged(n));
                }
            };
            cm.registerDefaultNetworkCallback(cb);
            networks = cm;
            networkWatch = cb;
        } catch (RuntimeException ignored) {
            // no permission or too many callbacks in this process: ping + backoff remain
        }
    }

    private void networkChanged(Network n) {
        if (closed || networkWatch == null) return;
        Network before = network;
        network = n;
        // The first answer is the network we started on (Android sends it right after registering),
        // unless we started without one: then a retry is waiting its turn, and it goes now.
        boolean waiting = socket == null;
        if (before == null ? !waiting : before.equals(n)) return;
        main.removeCallbacks(reconnect);
        main.removeCallbacks(joinTimeout);
        main.removeCallbacks(beat);
        joined = false;
        retries = 0;
        WebSocket ws = socket;
        socket = null;
        if (ws != null) ws.cancel();
        state("reconnecting");
        connect();
    }

    void connect() {
        if (closed) return;
        main.removeCallbacks(reconnect);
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

            /**
             * The server closes the channel (it restarts, or moves its connections to another machine):
             * it will say nothing more. OkHttp only reports onClosed once WE have closed too; left at
             * that, the call had no signals until the next ping failed, 20 to 40 seconds later.
             */
            @Override
            public void onClosing(WebSocket ws, int code, String reason) {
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

    /** What the page hears; nothing once the call is over (a new one may already be running). */
    private void state(String s) {
        if (!leaving) listener.onState(s);
    }

    /**
     * The call ended here: `goodbye` ("hangup" or "bye") is the last word, then the channel closes.
     *
     * On an open channel it leaves at once. On a slow 3G, or while the phone moves from Wi-Fi to
     * mobile data, the channel is not joined yet: closing it then threw the goodbye away, and the
     * other phone stayed on "Connecting" or "Reconnecting" for up to 25 seconds. WhatsApp and
     * Signal keep trying to deliver a hangup after the screen is gone; so does this, for 20 s at
     * most, silently: whatever else was waiting is dropped and nothing more is heard.
     */
    void leave(JSONObject goodbye) {
        if (closed || leaving) return;
        leaving = true;
        queue.clear();
        send(goodbye);
        main.postDelayed(this::close, joined ? FLUSH_MS : GOODBYE_MS);
    }

    void close() {
        if (closed) return;
        closed = true;
        main.removeCallbacks(beat);
        main.removeCallbacks(joinTimeout);
        main.removeCallbacks(reconnect);
        if (networks != null && networkWatch != null) {
            try {
                networks.unregisterNetworkCallback(networkWatch);
            } catch (RuntimeException ignored) {
                // already gone
            }
        }
        networkWatch = null;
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
        main.removeCallbacks(joinTimeout);
        main.postDelayed(joinTimeout, JOIN_TIMEOUT_MS);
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
        // SignalFrame holds the rules (tested on the build machine). The channel's own event ("sig" or
        // "g") is this.event: the frame's outer event is always "broadcast".
        String kind = SignalFrame.kind(m, topic, joinRef, event);
        if (kind == null) return;
        switch (kind) {
            case SignalFrame.JOINED:
                joined = true;
                retries = 0;
                main.removeCallbacks(joinTimeout);
                state("joined");
                while (!queue.isEmpty()) push(queue.removeFirst());
                if (leaving) main.postDelayed(this::close, FLUSH_MS);
                else listener.onJoined();
                return;
            case SignalFrame.JOIN_ERROR:
                state("join-error");
                dropped();
                return;
            case SignalFrame.DROPPED:
                dropped();
                return;
            default:
                JSONObject sig = SignalFrame.signal(m, topic, event);
                if (sig != null && !leaving) listener.onMessage(sig);
        }
    }

    private void joinTimedOut() {
        if (closed || joined || socket == null) return;
        state("join-timeout");
        dropped();
    }

    private void dropped() {
        if (closed) return;
        joined = false;
        main.removeCallbacks(beat);
        main.removeCallbacks(joinTimeout);
        main.removeCallbacks(reconnect);
        WebSocket ws = socket;
        socket = null;
        if (ws != null) ws.cancel();
        state("reconnecting");
        long delay = retries < 4 ? (1L << retries) * 1000 : 10_000;
        retries++;
        main.postDelayed(reconnect, delay);
    }
}
