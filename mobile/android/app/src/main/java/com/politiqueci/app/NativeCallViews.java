package com.politiqueci.app;

import android.graphics.Outline;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.annotation.Nullable;
import org.webrtc.RendererCommon;
import org.webrtc.SurfaceViewRenderer;
import org.webrtc.VideoTrack;

/**
 * Native video for native calls (NativeCallEngine). The page keeps drawing the call screen (names,
 * buttons, timer) and tells us where the pictures go (lib/native-rtc.ts). Full-screen call: the
 * renderers sit behind the web view, which is see-through there. Minimised call: a second pair sits
 * over the page (media overlay) for the small floating tile; touches still reach the page. A video
 * never goes through the web view, so a page reload or a crashed renderer cannot stop the picture.
 * Android twin of mobile/ios/App/App/NativeCallViews.swift.
 */
final class NativeCallViews implements NativeCallEngine.Video {
    static final class Slot {
        float x, y, w, h, r;
        boolean fill;
    }

    interface Clear {
        void webSeeThrough(boolean on);
    }

    private final ViewGroup host;
    private final WebView web;
    // Full-size layers right under and right over the web view.
    private final FrameLayout[] layers = new FrameLayout[2];
    private final Clear clear;
    private final NativeCallEngine engine;
    // [0] under the page, [1] over it (the minimised tile).
    private final SurfaceViewRenderer[] remote = new SurfaceViewRenderer[2];
    private final SurfaceViewRenderer[] local = new SurfaceViewRenderer[2];
    private VideoTrack remoteTrack;
    private VideoTrack localTrack;
    /** Group calls: per member (device id), a renderer per layer and the member's track. */
    private final java.util.Map<String, SurfaceViewRenderer[]> groupViews = new java.util.HashMap<>();
    private final java.util.Map<String, VideoTrack> groupTracks = new java.util.HashMap<>();
    private boolean mirrored = true;
    /** Places the last layout again (its rects are kept in it); null before the first and after hideAll. */
    @Nullable private Runnable again;

    NativeCallViews(ViewGroup host, WebView web, NativeCallEngine engine, Clear clear) {
        this.host = host;
        this.web = web;
        this.engine = engine;
        this.clear = clear;
        for (int i = 0; i < 2; i++) {
            FrameLayout f = new FrameLayout(host.getContext());
            f.setClickable(false);
            f.setFocusable(false);
            f.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            ViewGroup.LayoutParams full = new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            if (i == 0) host.addView(f, Math.max(0, host.indexOfChild(web)), full);
            else host.addView(f, full);
            layers[i] = f;
        }
        engine.video = this;
        remote(engine.remoteVideo());
        // A screen built again during a live shows the streamer's picture too, not only a call's.
        NativeLive live = NativeLive.peek();
        if (live != null && live.isOpen()) local(live.localVideo(), live.frontCamera());
        else local(engine.localVideo(), engine.frontCamera());
        // And in a group call, everyone's: their connections go on, nothing announces their pictures again.
        for (java.util.Map.Entry<String, VideoTrack> e : engine.groupVideos().entrySet()) group(e.getKey(), e.getValue());
    }

    private SurfaceViewRenderer renderer(SurfaceViewRenderer[] set, int layer) {
        if (set[layer] != null) return set[layer];
        SurfaceViewRenderer v = new SurfaceViewRenderer(host.getContext());
        v.init(engine.egl().getEglBaseContext(), null);
        v.setEnableHardwareScaler(true);
        v.setVisibility(View.GONE);
        v.setClickable(false);
        v.setFocusable(false);
        layers[layer].addView(v, new FrameLayout.LayoutParams(1, 1));
        set[layer] = v;
        return v;
    }

    @Override
    public void remote(@Nullable VideoTrack track) {
        if (remoteTrack == track) return;
        for (SurfaceViewRenderer v : remote) if (v != null && remoteTrack != null) remoteTrack.removeSink(v);
        remoteTrack = track;
        // The renderer gets the new track from the layout, said again now: the page may not speak again
        // for a while, and the call stayed without pictures until something on its screen moved.
        hide(remote);
        placeAgain();
    }

    private void placeAgain() {
        if (again != null) again.run();
    }

    @Override
    public void local(@Nullable VideoTrack track, boolean mirrored) {
        this.mirrored = mirrored;
        for (SurfaceViewRenderer v : local) if (v != null) v.setMirror(mirrored);
        if (localTrack == track) return;
        for (SurfaceViewRenderer v : local) if (v != null && localTrack != null) localTrack.removeSink(v);
        localTrack = track;
        hide(local);
        placeAgain();
    }

    @Override
    public void group(String device, @Nullable VideoTrack track) {
        VideoTrack old = groupTracks.get(device);
        if (old == track) return;
        SurfaceViewRenderer[] set = groupViews.get(device);
        if (set != null) {
            for (SurfaceViewRenderer v : set) {
                if (v == null) continue;
                if (old != null) old.removeSink(v);
                v.setVisibility(View.GONE);
            }
        }
        if (track == null) {
            groupTracks.remove(device);
            if (set != null) {
                for (int i = 0; i < 2; i++) {
                    if (set[i] != null) {
                        layers[i].removeView(set[i]);
                        set[i].release();
                    }
                }
                groupViews.remove(device);
            }
        } else {
            groupTracks.put(device, track);
            if (set == null) groupViews.put(device, new SurfaceViewRenderer[2]);
        }
        placeAgain();
    }

    /** Rects in CSS pixels of the page; `density` turns them into screen pixels. */
    void layout(@Nullable Slot r, @Nullable Slot l, boolean top, float density) {
        layout(r, l, java.util.Collections.emptyMap(), top, density);
    }

    void layout(@Nullable Slot r, @Nullable Slot l, java.util.Map<String, Slot> g, boolean top, float density) {
        again = () -> layout(r, l, g, top, density);
        int layer = top ? 1 : 0;
        // The smaller picture is the one over the other: yours, or theirs after a swap.
        boolean mineOver = l != null && (r == null || remoteTrack == null || l.w * l.h <= r.w * r.h);
        place(remote, remoteTrack, r, layer, density, false, l != null && !mineOver);
        boolean any = (r != null && remoteTrack != null) || (l != null && localTrack != null);
        for (java.util.Map.Entry<String, SurfaceViewRenderer[]> e : groupViews.entrySet()) {
            Slot s = g.get(e.getKey());
            VideoTrack t = groupTracks.get(e.getKey());
            place(e.getValue(), t, s, layer, density, false, false);
            if (s != null && t != null) any = true;
        }
        place(local, localTrack, l, layer, density, true, mineOver);
        clear.webSeeThrough(!top && any);
    }

    private void place(SurfaceViewRenderer[] set, @Nullable VideoTrack track, @Nullable Slot s, int layer, float density, boolean isLocal, boolean over) {
        // The other layer's renderer lets go of the track.
        SurfaceViewRenderer other = set[1 - layer];
        if (other != null) {
            if (track != null) track.removeSink(other);
            other.setVisibility(View.GONE);
        }
        if (s == null || track == null) {
            if (set[layer] != null) {
                if (track != null) track.removeSink(set[layer]);
                set[layer].setVisibility(View.GONE);
            }
            return;
        }
        SurfaceViewRenderer v = renderer(set, layer);
        raise(v, over);
        v.setScalingType(s.fill ? RendererCommon.ScalingType.SCALE_ASPECT_FILL : RendererCommon.ScalingType.SCALE_ASPECT_FIT);
        if (isLocal) v.setMirror(mirrored);
        int[] webAt = new int[2];
        int[] hostAt = new int[2];
        web.getLocationInWindow(webAt);
        layers[layer].getLocationInWindow(hostAt);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(Math.round(s.w * density), Math.round(s.h * density));
        lp.leftMargin = webAt[0] - hostAt[0] + Math.round(s.x * density);
        lp.topMargin = webAt[1] - hostAt[1] + Math.round(s.y * density);
        // The page repeats itself; the same place again is no work for the screen.
        ViewGroup.LayoutParams was = v.getLayoutParams();
        if (!(was instanceof FrameLayout.LayoutParams) || was.width != lp.width || was.height != lp.height
            || ((FrameLayout.LayoutParams) was).leftMargin != lp.leftMargin || ((FrameLayout.LayoutParams) was).topMargin != lp.topMargin) {
            v.setLayoutParams(lp);
        }
        final float radius = s.r * density;
        v.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), radius);
            }
        });
        v.setClipToOutline(radius > 0);
        if (v.getVisibility() != View.VISIBLE) {
            v.setVisibility(View.VISIBLE);
            track.addSink(v);
        }
    }

    /**
     * Each video is a surface of its own, and Android stacks two of the same kind by which came last,
     * whatever the order of their views: the other person's picture, always the last to arrive, covered
     * your own. Only the one marked here is above the others. Android reads the mark when the view joins
     * the screen, so a swap takes it out for an instant.
     */
    private static void raise(SurfaceViewRenderer v, boolean over) {
        if (Boolean.valueOf(over).equals(v.getTag())) return;
        v.setTag(over);
        ViewGroup in = (ViewGroup) v.getParent();
        if (in != null) in.removeView(v);
        v.setZOrderMediaOverlay(over);
        if (in != null) in.addView(v);
    }

    private void hide(SurfaceViewRenderer[] set) {
        for (SurfaceViewRenderer v : set) if (v != null) v.setVisibility(View.GONE);
    }

    /**
     * This screen is gone (closed, or built again after its renderer was taken for memory): every
     * renderer lets go of its track and of its drawing thread. The call goes on; the next screen
     * has views of its own.
     */
    void release() {
        if (engine.video == this) engine.video = null;
        again = null;
        remote(null);
        local(null, mirrored);
        for (String device : new java.util.ArrayList<>(groupTracks.keySet())) group(device, null);
        for (int i = 0; i < 2; i++) {
            if (remote[i] != null) remote[i].release();
            if (local[i] != null) local[i].release();
            remote[i] = null;
            local[i] = null;
            layers[i].removeAllViews();
            host.removeView(layers[i]);
        }
    }

    void hideAll() {
        again = null;
        hide(remote);
        hide(local);
        for (SurfaceViewRenderer[] set : groupViews.values()) hide(set);
        clear.webSeeThrough(false);
    }
}
