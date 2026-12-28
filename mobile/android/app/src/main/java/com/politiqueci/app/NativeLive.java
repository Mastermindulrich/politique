package com.politiqueci.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.webrtc.AudioSource;
import org.webrtc.AudioTrack;
import org.webrtc.Camera2Enumerator;
import org.webrtc.CameraVideoCapturer;
import org.webrtc.DataChannel;
import org.webrtc.DefaultVideoDecoderFactory;
import org.webrtc.HardwareVideoEncoderFactory;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.RtpParameters;
import org.webrtc.RtpReceiver;
import org.webrtc.RtpTransceiver;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.SimulcastVideoEncoderFactory;
import org.webrtc.SoftwareVideoEncoderFactory;
import org.webrtc.SurfaceTextureHelper;
import org.webrtc.VideoSource;
import org.webrtc.VideoTrack;
import org.webrtc.audio.JavaAudioDeviceModule;

/**
 * The live publisher in the app (the streamer, or a guest on screen): camera and microphone are
 * sent to Cloudflare from here, not from the web view. The page keeps the room (comments, guests,
 * the server's offer/answer through /api/live) and hands us the descriptions; the picture is drawn
 * by NativeCallViews under the see-through page, and CallService ("Live now", "End live") keeps the
 * camera and microphone when the streamer switches apps. A page reload or a WebView crash no longer
 * cuts the live: the page picks it up again with liveCurrent (its tag says which live).
 *
 * Same versions of the picture as lib/live-client.ts (simulcast a/b/c), made by
 * SimulcastVideoEncoderFactory (hardware encoder per version, software when it cannot).
 */
final class NativeLive {

    interface Events {
        void emit(JSONObject data);
    }

    private static NativeLive instance;

    static synchronized NativeLive get(Context ctx) {
        if (instance == null) instance = new NativeLive(ctx.getApplicationContext());
        return instance;
    }

    @Nullable
    static NativeLive peek() {
        return instance;
    }

    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private PeerConnectionFactory factory;
    private JavaAudioDeviceModule adm;

    Events events;

    private boolean open;
    private String role = "host";
    private int maxHeight = 720;
    private boolean front = true;
    private boolean micOn = true;
    private boolean connected;
    @Nullable private JSONObject tag;
    /** This live holds the phone's call sound (CallAudio) until stop. */
    private boolean holdsAudio;

    private AudioSource audioSource;
    private AudioTrack audioTrack;
    private VideoSource videoSource;
    private VideoTrack videoTrack;
    private CameraVideoCapturer capturer;
    private SurfaceTextureHelper textures;
    private PeerConnection pc;
    private RtpTransceiver videoTx;
    private RtpTransceiver audioTx;
    @Nullable private Runnable gatheredDone;
    @Nullable private Runnable lostTimer;
    @Nullable private Runnable watchTimer;
    /** Brings the camera back when another app or the phone took it (CameraWatch). */
    private final CameraWatch camWatch = new CameraWatch("live", () -> open && capturer != null, this::restartCamera);
    /** The size the camera captures at, for this phone and its heat (CaptureSize). */
    private final CaptureSize size;

    private NativeLive(Context ctx) {
        this.ctx = ctx;
        this.size = new CaptureSize(ctx, "live", this::resizeCamera);
    }

    boolean isOpen() {
        return open;
    }

    private NativeCallEngine engine() {
        return NativeCallEngine.get(ctx);
    }

    private void ensureFactory() {
        if (factory != null) return;
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(ctx).createInitializationOptions());
        adm = JavaAudioDeviceModule.builder(ctx)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .createAudioDeviceModule();
        org.webrtc.EglBase.Context gl = engine().egl().getEglBaseContext();
        factory = PeerConnectionFactory.builder()
            .setAudioDeviceModule(adm)
            .setVideoEncoderFactory(new SimulcastVideoEncoderFactory(new HardwareVideoEncoderFactory(gl, true, true), new SoftwareVideoEncoderFactory()))
            .setVideoDecoderFactory(new DefaultVideoDecoderFactory(gl))
            .createPeerConnectionFactory();
    }

    // ---------------------------------------------------------------------------------------
    // camera and microphone
    // ---------------------------------------------------------------------------------------

    /** Camera and microphone on, the preview in the page's "local" slot. Returns an error code or null. */
    @Nullable
    String openCapture(boolean wantFront, int height, boolean mic, String title) {
        if (engine().active()) return "busy";
        if (open) {
            micOn = mic;
            if (audioTrack != null) audioTrack.setEnabled(mic);
            return null;
        }
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return "denied";
        }
        ensureFactory();
        front = wantFront;
        // 1080p only where the phone can carry three encoded versions of it (CaptureSize).
        maxHeight = height == 1080 && !CaptureSize.lowEnd(ctx) ? 1080 : 720;
        micOn = mic;
        // Communication mode, the phone's sound for the live (other apps' music pauses), and the
        // loudspeaker unless a headset or wireless mic is connected (then that one is kept).
        if (!holdsAudio) {
            CallAudio.begin(ctx, true);
            holdsAudio = true;
        }
        MediaConstraints ac = new MediaConstraints();
        ac.optional.add(new MediaConstraints.KeyValuePair("googEchoCancellation", "true"));
        ac.optional.add(new MediaConstraints.KeyValuePair("googNoiseSuppression", "true"));
        ac.optional.add(new MediaConstraints.KeyValuePair("googAutoGainControl", "true"));
        audioSource = factory.createAudioSource(ac);
        audioTrack = factory.createAudioTrack("la0", audioSource);
        audioTrack.setEnabled(mic);
        videoSource = factory.createVideoSource(false);
        videoSource.setVideoProcessor(VideoEffects.get(ctx).processor());
        videoTrack = factory.createVideoTrack("lv0", videoSource);
        open = true;
        startCamera();
        // Camera and microphone keep going when the streamer switches apps.
        CallService.start(ctx, title, true, "/direct", true);
        return null;
    }

    private void startCamera() {
        if (capturer == null) {
            Camera2Enumerator cams = new Camera2Enumerator(ctx);
            String pick = CameraPick.any(cams.getDeviceNames(), cams::isFrontFacing, front);
            if (pick == null) return;
            // A phone with a camera on one side only: say which one it is (the front one is mirrored).
            front = cams.isFrontFacing(pick);
            capturer = cams.createCapturer(pick, camWatch);
            camWatch.reset();
            textures = SurfaceTextureHelper.create("politique-live-camera", engine().egl().getEglBaseContext());
            capturer.initialize(textures, ctx, videoSource.getCapturerObserver());
        }
        try {
            size.start(maxHeight);
            int[] at = size.now();
            capturer.startCapture(at[0], at[1], at[2]);
        } catch (Exception e) {
            return;
        }
        NativeCallEngine.Video v = engine().video;
        if (v != null) v.local(videoTrack, front);
    }

    /** The phone heated up or cooled down (CaptureSize): same camera, new size. */
    private void resizeCamera() {
        if (!open || capturer == null) return;
        int[] at = size.now();
        capturer.changeCaptureFormat(at[0], at[1], at[2]);
    }

    /** The camera was taken away (CameraWatch): same capturer, capture started again. */
    private void restartCamera() {
        if (!open || capturer == null) return;
        try {
            capturer.stopCapture();
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        startCamera();
    }

    /** Front or back camera; `done` gets the camera now in use. */
    void flip(boolean wantFront, java.util.function.Consumer<Boolean> done) {
        if (!open || capturer == null || wantFront == front) {
            done.accept(front);
            return;
        }
        Camera2Enumerator cams = new Camera2Enumerator(ctx);
        String other = CameraPick.side(cams.getDeviceNames(), cams::isFrontFacing, wantFront);
        if (other == null) {
            done.accept(front);
            return;
        }
        capturer.switchCamera(new CameraVideoCapturer.CameraSwitchHandler() {
            @Override
            public void onCameraSwitchDone(boolean isFront) {
                main.post(() -> {
                    front = isFront;
                    NativeCallEngine.Video v = engine().video;
                    if (v != null) v.local(videoTrack, front);
                    done.accept(front);
                });
            }

            @Override
            public void onCameraSwitchError(String error) {
                main.post(() -> done.accept(front));
            }
        }, other);
    }

    void setMic(boolean on) {
        micOn = on;
        if (audioTrack != null) audioTrack.setEnabled(on);
    }

    // ---------------------------------------------------------------------------------------
    // connection
    // ---------------------------------------------------------------------------------------

    interface OfferDone {
        void done(@Nullable String sdp, JSONArray tracks);
    }

    /**
     * Our offer for Cloudflare, once the phone has listed its network paths (at most 1.5 s). `done` is
     * always answered, once: with null when it failed, or when the live ended or connected again
     * meanwhile. That connection no longer exists then, and touching it would close the app.
     */
    void offer(List<PeerConnection.IceServer> ice, String asRole, OfferDone done) {
        if (!open || videoTrack == null || audioTrack == null) {
            done.done(null, new JSONArray());
            return;
        }
        dropConnection();
        role = "guest".equals(asRole) ? "guest" : "host";
        PeerConnection.RTCConfiguration config = new PeerConnection.RTCConfiguration(ice);
        config.bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE;
        config.rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE;
        config.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        config.continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE;
        final Link link = new Link();
        final PeerConnection p = factory.createPeerConnection(config, link);
        if (p == null) {
            done.done(null, new JSONArray());
            return;
        }
        link.p = p;
        pc = p;
        List<String> streams = Collections.singletonList("live");
        videoTx = p.addTransceiver(videoTrack, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY, streams, layers()));
        audioTx = p.addTransceiver(audioTrack, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY, streams));
        p.createOffer(new Sdp() {
            @Override
            public void onCreateSuccess(SessionDescription sdp) {
                main.post(() -> {
                    if (pc != p) {
                        done.done(null, new JSONArray());
                        return;
                    }
                    p.setLocalDescription(new Sdp() {
                        @Override
                        public void onSetSuccess() {
                            main.post(() -> {
                                if (pc != p) {
                                    done.done(null, new JSONArray());
                                    return;
                                }
                                whenGathered(p, () -> {
                                    if (pc != p) {
                                        done.done(null, new JSONArray());
                                        return;
                                    }
                                    JSONArray tracks = new JSONArray();
                                    try {
                                        if (videoTx != null && videoTx.getMid() != null) tracks.put(new JSONObject().put("mid", videoTx.getMid()).put("kind", "video"));
                                        if (audioTx != null && audioTx.getMid() != null) tracks.put(new JSONObject().put("mid", audioTx.getMid()).put("kind", "audio"));
                                    } catch (Exception ignored) {
                                        // JSON with plain strings does not fail.
                                    }
                                    SessionDescription local = p.getLocalDescription();
                                    done.done(local == null ? null : local.description, tracks);
                                });
                            });
                        }

                        @Override
                        public void onSetFailure(String error) {
                            main.post(() -> done.done(null, new JSONArray()));
                        }
                    }, sdp);
                });
            }

            @Override
            public void onCreateFailure(String error) {
                main.post(() -> done.done(null, new JSONArray()));
            }
        }, new MediaConstraints());
    }

    /** The same versions as the web (lib/live-client.ts LAYERS). */
    private List<RtpParameters.Encoding> layers() {
        List<RtpParameters.Encoding> out = new ArrayList<>();
        if ("guest".equals(role)) {
            out.add(layer("b", 1_000_000, 30, 1));
            out.add(layer("c", 200_000, 20, 4));
        } else if (maxHeight == 1080) {
            out.add(layer("a", 3_000_000, 30, 1));
            out.add(layer("b", 1_000_000, 30, 2));
            out.add(layer("c", 300_000, 20, 4));
        } else {
            out.add(layer("a", 1_800_000, 30, 1));
            out.add(layer("b", 700_000, 30, 2));
            out.add(layer("c", 200_000, 20, 4));
        }
        return out;
    }

    private static RtpParameters.Encoding layer(String rid, int bps, int fps, double down) {
        RtpParameters.Encoding e = new RtpParameters.Encoding(rid, true, down);
        e.maxBitrateBps = bps;
        e.maxFramerate = fps;
        return e;
    }

    private void whenGathered(PeerConnection p, Runnable go) {
        if (p.iceGatheringState() == PeerConnection.IceGatheringState.COMPLETE) {
            go.run();
            return;
        }
        final boolean[] fired = {false};
        Runnable once = () -> {
            if (fired[0]) return;
            fired[0] = true;
            go.run();
        };
        gatheredDone = once;
        main.postDelayed(() -> {
            if (pc == p) gatheredDone = null;
            once.run();
        }, 1500);
    }

    interface Done {
        void done(boolean ok);
    }

    /** Cloudflare's answer. */
    void answer(String sdp, @Nullable JSONObject withTag, Done done) {
        if (withTag != null) tag = withTag;
        final PeerConnection p = pc;
        if (p == null) {
            done.done(false);
            return;
        }
        p.setRemoteDescription(new Sdp() {
            @Override
            public void onSetSuccess() {
                main.post(() -> {
                    if (pc != p) {
                        done.done(false);
                        return;
                    }
                    // A connection that never comes up (the request passes, the video does not) is lost too.
                    cancel(watchTimer);
                    watchTimer = () -> {
                        if (pc == p && !connected) lost();
                    };
                    main.postDelayed(watchTimer, 20_000);
                    done.done(true);
                });
            }

            @Override
            public void onSetFailure(String error) {
                main.post(() -> done.done(false));
            }
        }, new SessionDescription(SessionDescription.Type.ANSWER, sdp));
    }

    private void lost() {
        connected = false;
        emit("lost");
    }

    private void emit(String state) {
        if (events == null) return;
        JSONObject d = new JSONObject();
        try {
            d.put("state", state);
        } catch (Exception ignored) {
            // A plain string does not fail.
        }
        events.emit(d);
    }

    private void cancel(@Nullable Runnable r) {
        if (r != null) main.removeCallbacks(r);
    }

    private void dropConnection() {
        cancel(lostTimer);
        cancel(watchTimer);
        lostTimer = null;
        watchTimer = null;
        gatheredDone = null;
        connected = false;
        if (pc != null) {
            PeerConnection p = pc;
            pc = null;
            try {
                p.dispose();
            } catch (Exception ignored) {
                // Already closed.
            }
        }
        videoTx = null;
        audioTx = null;
    }

    /** The live ended, or this phone left the screen: everything stops. */
    void stop(boolean tellPage) {
        if (!open) return;
        dropConnection();
        VideoEffects.get(ctx).clear();
        size.stop();
        if (capturer != null) {
            try {
                capturer.stopCapture();
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            capturer.dispose();
            capturer = null;
        }
        if (textures != null) {
            textures.dispose();
            textures = null;
        }
        NativeCallEngine.Video v = engine().video;
        if (v != null) v.local(null, false);
        if (videoTrack != null) videoTrack.dispose();
        if (videoSource != null) videoSource.dispose();
        if (audioTrack != null) audioTrack.dispose();
        if (audioSource != null) audioSource.dispose();
        videoTrack = null;
        videoSource = null;
        audioTrack = null;
        audioSource = null;
        open = false;
        tag = null;
        if (holdsAudio) {
            holdsAudio = false;
            CallAudio.end(ctx);
        }
        CallService.stop(ctx);
        MainActivity.callOver();
        if (tellPage) emit("stopped");
    }

    /** My picture while on air, for a screen built during the live (null otherwise). */
    @Nullable
    VideoTrack localVideo() {
        return open ? videoTrack : null;
    }

    boolean frontCamera() {
        return front;
    }

    /** What the page needs to pick the live up again after a reload. */
    JSONObject snapshot() {
        JSONObject s = new JSONObject();
        try {
            s.put("open", open);
            s.put("connected", connected);
            s.put("role", role);
            s.put("facing", front ? "user" : "environment");
            s.put("mic", micOn);
            s.put("maxHeight", maxHeight);
            if (tag != null) s.put("tag", tag);
        } catch (Exception ignored) {
            // Plain values do not fail.
        }
        return s;
    }

    // ---------------------------------------------------------------------------------------
    // what the connection reports
    // ---------------------------------------------------------------------------------------

    /**
     * Listens to one connection (WebRTC's threads: hops to the main one). A late report from the
     * connection before must not touch the present one: "failed" would cut a live that just came
     * back, "paths listed" would send its offer without any path.
     */
    private final class Link implements PeerConnection.Observer {
        /** Set and read on the main thread. */
        @Nullable PeerConnection p;

        private boolean current() {
            return p != null && p == pc;
        }

        @Override
        public void onConnectionChange(PeerConnection.PeerConnectionState state) {
            main.post(() -> {
                if (!current()) return;
                cancel(lostTimer);
                lostTimer = null;
                if (state == PeerConnection.PeerConnectionState.CONNECTED) {
                    connected = true;
                    cancel(watchTimer);
                    emit("connected");
                } else if (state == PeerConnection.PeerConnectionState.FAILED) {
                    lost();
                } else if (state == PeerConnection.PeerConnectionState.DISCONNECTED) {
                    // Often heals by itself (a tunnel, a lift): give it a few seconds.
                    lostTimer = () -> {
                        if (current() && p.connectionState() == PeerConnection.PeerConnectionState.DISCONNECTED) lost();
                    };
                    main.postDelayed(lostTimer, 6000);
                }
            });
        }

        @Override
        public void onIceGatheringChange(PeerConnection.IceGatheringState state) {
            if (state != PeerConnection.IceGatheringState.COMPLETE) return;
            main.post(() -> {
                if (!current()) return;
                Runnable go = gatheredDone;
                gatheredDone = null;
                if (go != null) go.run();
            });
        }

        @Override public void onSignalingChange(PeerConnection.SignalingState state) {}
        @Override public void onIceConnectionChange(PeerConnection.IceConnectionState state) {}
        @Override public void onIceConnectionReceivingChange(boolean receiving) {}
        @Override public void onIceCandidate(IceCandidate candidate) {}
        @Override public void onIceCandidatesRemoved(IceCandidate[] candidates) {}
        @Override public void onAddStream(MediaStream stream) {}
        @Override public void onRemoveStream(MediaStream stream) {}
        @Override public void onDataChannel(DataChannel channel) {}
        @Override public void onRenegotiationNeeded() {}
        @Override public void onAddTrack(RtpReceiver receiver, MediaStream[] streams) {}
    }

    /** SdpObserver with nothing to do by default. */
    private abstract static class Sdp implements SdpObserver {
        @Override public void onCreateSuccess(SessionDescription sdp) {}
        @Override public void onSetSuccess() {}
        @Override public void onCreateFailure(String error) {}
        @Override public void onSetFailure(String error) {}
    }
}
