package com.politiqueci.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Color;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.webrtc.PeerConnection;

/**
 * The site's handle on the native call engine (plugin "PolitiqueRTC", lib/native-rtc.ts), the same
 * contract as the iPhone app's (mobile/ios/App/App/PolitiqueRTCPlugin.swift). The page sets a call
 * up as before, then hands it over: from then on the media and the call's signalling are native and
 * the page only draws the call screen. A page that reloads during a call asks current() and shows
 * the call screen again; the call itself never stops.
 */
@CapacitorPlugin(name = "PolitiqueRTC")
public class PolitiqueRTCPlugin extends Plugin {

    private NativeCallViews views;
    private NativeCallEngine.Events callEvents;
    private NativeLive.Events liveEvents;
    private Runnable effectsFail;

    /** A conversation's bubble is a second page of the app: the call, its events and its pictures stay with the app's own. */
    private boolean inBubble() {
        return getActivity() instanceof MainActivity && ((MainActivity) getActivity()).bubble();
    }

    @Override
    public void load() {
        if (inBubble()) return;
        NativeCallEngine engine = NativeCallEngine.get(getContext());
        engine.events = callEvents = (name, data) -> {
            if ("ended".equals(name) && views != null) views.hideAll();
            notifyListeners(name, toJS(data), "ended".equals(name));
        };
        NativeLive.get(getContext()).events = liveEvents = data -> {
            if ("stopped".equals(data.optString("state")) && views != null) getActivity().runOnUiThread(views::hideAll);
            notifyListeners("live", toJS(data));
        };
        VideoEffects.get(getContext()).onFail = effectsFail = () -> notifyListeners("effects", new JSObject().put("state", "failed"));
        views = new NativeCallViews(
            (android.view.ViewGroup) bridge.getWebView().getParent(),
            bridge.getWebView(),
            engine,
            on -> {
                // The page is see-through while the call's video is under it; its colour comes back after.
                if (on) bridge.getWebView().setBackgroundColor(Color.TRANSPARENT);
                else if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).repaint();
            }
        );
    }

    /** The screen is gone for good: the engines stop talking to its page, unless a newer one took over. */
    @Override
    protected void handleOnDestroy() {
        if (callEvents != null) {
            NativeCallEngine engine = NativeCallEngine.get(getContext());
            if (engine.events == callEvents) engine.events = null;
            NativeLive live = NativeLive.get(getContext());
            if (live.events == liveEvents) live.events = null;
            VideoEffects effects = VideoEffects.get(getContext());
            if (effects.onFail == effectsFail) effects.onFail = null;
        }
        if (views != null) {
            views.release();
            views = null;
        }
        super.handleOnDestroy();
    }

    private static JSObject toJS(JSONObject o) {
        try {
            return JSObject.fromJSONObject(o);
        } catch (Exception e) {
            return new JSObject();
        }
    }

    private NativeCallEngine engine() {
        return NativeCallEngine.get(getContext());
    }

    @PluginMethod
    public void info(PluginCall call) {
        if (inBubble()) {
            call.reject("bubble", "bubble");
            return;
        }
        JSObject r = new JSObject();
        r.put("version", NativeCallEngine.VERSION);
        r.put("pip", true);
        r.put("live", true);
        // Filters, backgrounds and face effects drawn by the app (VideoEffects): the page shows their button.
        r.put("effects", 1);
        // Answers "stall" itself (NativeCallEngine.pictureAsked).
        r.put("heals", 1);
        call.resolve(r);
    }

    /** The look of my picture in this call or live, as nativeLook (lib/call-effects.ts) describes it. */
    @PluginMethod
    public void setEffects(PluginCall call) {
        getActivity().runOnUiThread(() -> VideoEffects.get(getContext()).set(call.getData(), err -> {
            if (err == null) call.resolve();
            else call.reject(err, err);
        }));
    }

    /** The look being shown, as the page named it (a page loaded again shows it as chosen). */
    @PluginMethod
    public void effects(PluginCall call) {
        getActivity().runOnUiThread(() -> call.resolve(new JSObject().put("tag", VideoEffects.get(getContext()).tag())));
    }

    @PluginMethod
    public void start(PluginCall call) {
        String role = call.getString("role");
        NativeCallEngine.Options o = new NativeCallEngine.Options();
        o.callId = call.getString("callId");
        o.role = role;
        o.deviceId = call.getString("deviceId");
        o.userId = call.getString("userId");
        o.realtimeUrl = call.getString("realtimeUrl");
        o.anonKey = call.getString("anonKey");
        if (o.callId == null || o.deviceId == null || o.userId == null || o.realtimeUrl == null || o.anonKey == null || !("caller".equals(role) || "callee".equals(role))) {
            call.reject("missing options", "bad-options");
            return;
        }
        o.peerDevice = call.getString("peerDevice");
        o.video = Boolean.TRUE.equals(call.getBoolean("video", false));
        o.peerName = call.getString("peerName", "");
        o.peerAvatar = call.getString("peerAvatar");
        o.conversationId = call.getString("conversationId");
        o.group = Boolean.TRUE.equals(call.getBoolean("group", false));
        o.me = call.getObject("me");
        List<PeerConnection.IceServer> servers = iceServers(call);
        if (servers.isEmpty()) {
            call.reject("no relay servers", "no-ice");
            return;
        }
        o.ice = servers;
        // The app opens the microphone (and camera) itself: it needs the permissions the page had.
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED
            || (o.video && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)) {
            call.reject("permission", "permission");
            return;
        }
        getActivity().runOnUiThread(() -> {
            String err = engine().start(o);
            if (err != null) call.reject(err, err);
            else {
                // Keeps the microphone (and camera) when the member leaves the app.
                CallService.start(getContext(), o.peerName, o.video, o.conversationId == null ? "/messages" : "/messages/" + o.conversationId);
                call.resolve(toJS(engine().snapshot()));
            }
        });
    }

    @PluginMethod
    public void current(PluginCall call) {
        NativeCallEngine e = NativeCallEngine.peek();
        if (e == null) {
            JSObject r = new JSObject();
            r.put("version", NativeCallEngine.VERSION);
            r.put("phase", "idle");
            call.resolve(r);
            return;
        }
        getActivity().runOnUiThread(() -> call.resolve(toJS(e.snapshot())));
    }

    @PluginMethod
    public void hangup(PluginCall call) {
        String reason = call.getString("reason", "ended");
        String site = call.getString("site", "page");
        getActivity().runOnUiThread(() -> {
            engine().finish(reason, true, site);
            call.resolve();
        });
    }

    @PluginMethod
    public void detach(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            engine().detach();
            if (views != null) views.hideAll();
            call.resolve();
        });
    }

    @PluginMethod
    public void setMic(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        getActivity().runOnUiThread(() -> {
            engine().setMic(on);
            call.resolve();
        });
    }

    @PluginMethod
    public void setCamera(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        String facing = call.getString("facing");
        Boolean front = facing == null ? null : !"environment".equals(facing);
        getActivity().runOnUiThread(() -> {
            engine().setCamera(on, front);
            call.resolve();
        });
    }

    @PluginMethod
    public void setSpeaker(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", true));
        getActivity().runOnUiThread(() -> {
            engine().setSpeaker(on);
            call.resolve();
        });
    }

    /** Signals the page still owns (reactions, the switch to a group call). */
    @PluginMethod
    public void send(PluginCall call) {
        String k = call.getString("k");
        if (!"react".equals(k) && !"upgrade".equals(k) && !"media".equals(k)) {
            call.reject("kind not allowed", "bad-kind");
            return;
        }
        JSObject d = call.getObject("d");
        getActivity().runOnUiThread(() -> {
            engine().sendFromPage(k, d);
            call.resolve();
        });
    }

    /** Where the call screen wants the pictures: {remote, local: {x, y, w, h, r, fill}, top}. */
    @PluginMethod
    public void layout(PluginCall call) {
        NativeCallViews.Slot r = slot(call.getObject("remote"));
        NativeCallViews.Slot l = slot(call.getObject("local"));
        boolean top = Boolean.TRUE.equals(call.getBoolean("top", false));
        float density = getContext().getResources().getDisplayMetrics().density;
        // Group calls: {group: {<device id>: slot}}.
        java.util.Map<String, NativeCallViews.Slot> g = new java.util.HashMap<>();
        JSObject group = call.getObject("group");
        if (group != null) {
            java.util.Iterator<String> keys = group.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                org.json.JSONObject raw = group.optJSONObject(k);
                if (raw == null) continue;
                try {
                    NativeCallViews.Slot s = slot(JSObject.fromJSONObject(raw));
                    if (s != null) g.put(k, s);
                } catch (org.json.JSONException ignored) {}
            }
        }
        getActivity().runOnUiThread(() -> {
            if (views != null) views.layout(r, l, g, top, density);
            call.resolve();
        });
    }

    private static List<PeerConnection.IceServer> iceServers(PluginCall call) {
        JSArray ice = call.getArray("ice");
        List<PeerConnection.IceServer> servers = new ArrayList<>();
        if (ice != null) {
            for (int i = 0; i < ice.length(); i++) {
                JSONObject s = ice.optJSONObject(i);
                if (s == null) continue;
                List<String> urls = new ArrayList<>();
                JSONArray list = s.optJSONArray("urls");
                if (list != null) for (int j = 0; j < list.length(); j++) urls.add(list.optString(j));
                else if (s.optString("urls", "").length() > 0) urls.add(s.optString("urls"));
                if (urls.isEmpty()) continue;
                PeerConnection.IceServer.Builder b = PeerConnection.IceServer.builder(urls);
                if (s.has("username")) b.setUsername(s.optString("username"));
                if (s.has("credential")) b.setPassword(s.optString("credential"));
                servers.add(b.createIceServer());
            }
        }
        return servers;
    }

    private static NativeCallViews.Slot slot(JSObject o) {
        if (o == null) return null;
        NativeCallViews.Slot s = new NativeCallViews.Slot();
        s.x = (float) o.optDouble("x", 0);
        s.y = (float) o.optDouble("y", 0);
        s.w = (float) o.optDouble("w", 0);
        s.h = (float) o.optDouble("h", 0);
        s.r = (float) o.optDouble("r", 0);
        s.fill = o.optBoolean("fill", true);
        return s.w > 1 && s.h > 1 ? s : null;
    }

    @PluginMethod
    public void stats(PluginCall call) {
        getActivity().runOnUiThread(() -> engine().stats(out -> call.resolve(toJS(out))));
    }

    // ---------------------------------------------------------------------------------------
    // lives (NativeLive): the streamer's or a guest's camera, sent from the app
    // ---------------------------------------------------------------------------------------

    private NativeLive live() {
        return NativeLive.get(getContext());
    }

    @PluginMethod
    public void liveOpen(PluginCall call) {
        boolean front = !"environment".equals(call.getString("facing"));
        int maxHeight = call.getInt("maxHeight", 720);
        boolean mic = !Boolean.FALSE.equals(call.getBoolean("mic", true));
        String title = call.getString("title", "POLITIQUE");
        getActivity().runOnUiThread(() -> {
            String err = live().openCapture(front, maxHeight, mic, title);
            if (err != null) call.reject(err, err);
            else call.resolve(toJS(live().snapshot()));
        });
    }

    @PluginMethod
    public void liveOffer(PluginCall call) {
        List<PeerConnection.IceServer> servers = iceServers(call);
        String role = call.getString("role", "host");
        getActivity().runOnUiThread(() -> live().offer(servers, role, (sdp, tracks) -> {
            if (sdp == null) {
                call.reject("offer failed", "failed");
                return;
            }
            JSObject r = new JSObject();
            r.put("sdp", sdp);
            r.put("tracks", tracks);
            call.resolve(r);
        }));
    }

    @PluginMethod
    public void liveAnswer(PluginCall call) {
        String sdp = call.getString("sdp");
        if (sdp == null) {
            call.reject("missing sdp", "bad-options");
            return;
        }
        JSONObject tag = call.getObject("tag");
        getActivity().runOnUiThread(() -> live().answer(sdp, tag, ok -> {
            if (ok) call.resolve();
            else call.reject("answer failed", "failed");
        }));
    }

    @PluginMethod
    public void liveMic(PluginCall call) {
        boolean on = !Boolean.FALSE.equals(call.getBoolean("on", true));
        getActivity().runOnUiThread(() -> {
            live().setMic(on);
            call.resolve();
        });
    }

    @PluginMethod
    public void liveCamera(PluginCall call) {
        boolean front = !"environment".equals(call.getString("facing"));
        getActivity().runOnUiThread(() -> live().flip(front, now -> {
            JSObject r = new JSObject();
            r.put("facing", now ? "user" : "environment");
            call.resolve(r);
        }));
    }

    @PluginMethod
    public void liveStop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            live().stop(false);
            if (views != null) views.hideAll();
            call.resolve();
        });
    }

    @PluginMethod
    public void liveCurrent(PluginCall call) {
        NativeLive l = NativeLive.peek();
        if (l == null) {
            JSObject r = new JSObject();
            r.put("open", false);
            call.resolve(r);
            return;
        }
        getActivity().runOnUiThread(() -> call.resolve(toJS(l.snapshot())));
    }
}
