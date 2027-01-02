package com.politiqueci.app;

import android.content.Context;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.Nullable;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;
import org.webrtc.AudioSource;
import org.webrtc.AudioTrack;
import org.webrtc.Camera2Enumerator;
import org.webrtc.CameraVideoCapturer;
import org.webrtc.DataChannel;
import org.webrtc.DefaultVideoDecoderFactory;
import org.webrtc.DefaultVideoEncoderFactory;
import org.webrtc.EglBase;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.MediaStreamTrack;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.RTCStats;
import org.webrtc.RtpParameters;
import org.webrtc.RtpReceiver;
import org.webrtc.RtpSender;
import org.webrtc.RtpTransceiver;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;
import org.webrtc.SurfaceTextureHelper;
import org.webrtc.VideoSource;
import org.webrtc.VideoTrack;
import org.webrtc.audio.JavaAudioDeviceModule;

/**
 * One-to-one calls run by the app itself, like WhatsApp: WebRTC, camera, microphone and the call's
 * signalling live in the app, kept alive by CallService, not in the web page. The page
 * (app/components/call/) rings, shows the call screen and sends commands; it can reload or its
 * renderer can crash, and the call goes on. Android twin of mobile/ios/App/App/NativeCallEngine.swift;
 * see docs/native-calls.md.
 *
 * Same wire protocol and media settings as the page's engine (lib/call-session.ts): relay-only ICE
 * through Cloudflare TURN, perfect negotiation (the callee is polite, the caller makes the offers),
 * Opus up to 96 kb/s with in-band FEC, HD video 720p30 capped at 2.5 Mb/s, "balanced".
 *
 * Every method runs on the main thread; WebRTC callbacks hop back to it.
 */
final class NativeCallEngine implements PeerConnection.Observer {
    static final int VERSION = 1;

    interface Events {
        void emit(String name, JSONObject data);
    }

    interface Video {
        void remote(@Nullable VideoTrack track);
        void local(@Nullable VideoTrack track, boolean mirrored);
        /** Group calls: a member's picture (null when it goes). */
        void group(String device, @Nullable VideoTrack track);
    }

    static final class Options {
        String callId;
        String role; // "caller" | "callee"
        String deviceId;
        String userId;
        String peerDevice;
        boolean video;
        List<PeerConnection.IceServer> ice = new ArrayList<>();
        String realtimeUrl;
        String anonKey;
        String peerName = "";
        String peerAvatar;
        String conversationId;
        /** A group call (lib/group-call.ts): channel gcall-<id>, every phone linked to every other. */
        boolean group;
        /** My profile {id, display_name, handle, avatar_url}: group "hello"/"desc" carry it. */
        JSONObject me;
    }

    static final int GROUP_MAX = 8;

    private static NativeCallEngine instance;

    static synchronized NativeCallEngine get(Context ctx) {
        if (instance == null) instance = new NativeCallEngine(ctx.getApplicationContext());
        return instance;
    }

    /** The engine if it was ever made (no WebRTC start-up just to ask). */
    @Nullable
    static NativeCallEngine peek() {
        return instance;
    }

    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private EglBase egl;
    private PeerConnectionFactory factory;
    private JavaAudioDeviceModule adm;

    Events events;
    Video video;

    private Options o;
    private String phase = "idle"; // idle, connecting, active, reconnecting, ended
    private long startedAt;
    private boolean micOn = true;
    private boolean camOn;
    private boolean front = true;
    private boolean remoteMic = true;
    private boolean remoteCam;
    private boolean remoteAway;
    private boolean heardPeer;

    /** Read from WebRTC's threads too (which connection a late event belongs to). */
    private volatile PeerConnection pc;
    private RealtimeSignal signal;
    private AudioSource audioSource;
    private AudioTrack audioTrack;
    private VideoSource videoSource;
    private VideoTrack videoTrack;
    private CameraVideoCapturer capturer;
    private SurfaceTextureHelper textures;
    /** Brings the camera back when another app or the phone took it (CameraWatch). */
    private final CameraWatch camWatch = new CameraWatch("call", () -> o != null && camOn && capturer != null, this::restartCamera, this::sendMedia);
    /** The caller's offer we already answered, and the answer: a repeated offer gets the same one back. */
    @Nullable private String answeredOffer;
    @Nullable private SessionDescription answer;
    private long healedAt;
    static final long CONNECT_TIMEOUT_MS = 30_000;
    private boolean capturing;
    /** The size the camera captures at, for this phone and its heat (CaptureSize). */
    private final CaptureSize size;
    private VideoTrack remoteVideo;
    private RtpTransceiver audioTx;
    private RtpTransceiver videoTx;
    private boolean makingOffer;
    private final List<IceCandidate> pendingCandidates = new ArrayList<>();
    private final List<JSONObject> sentCandidates = new ArrayList<>();
    private final List<Runnable> repeats = new ArrayList<>();
    private Runnable reconnectTimer;
    private Runnable giveUpTimer;
    /** When the caller last asked for a new path (ICE restart), 0 when none in this drop. */
    private long restartedAt;
    /** This call holds the phone's call sound (CallAudio) until teardown. */
    private boolean holdsAudio;
    private final Map<String, GroupLink> links = new java.util.LinkedHashMap<>();
    private long emptySince;

    private NativeCallEngine(Context ctx) {
        this.ctx = ctx;
        this.size = new CaptureSize(ctx, "call", this::resizeCamera);
    }

    /** One GL context shared by the camera, the encoders and the video views. */
    synchronized EglBase egl() {
        if (egl == null) egl = EglBase.create();
        return egl;
    }

    private void ensureFactory() {
        if (factory != null) return;
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(ctx).createInitializationOptions());
        adm = JavaAudioDeviceModule.builder(ctx)
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .createAudioDeviceModule();
        factory = PeerConnectionFactory.builder()
            .setAudioDeviceModule(adm)
            .setVideoEncoderFactory(new DefaultVideoEncoderFactory(egl().getEglBaseContext(), true, true))
            .setVideoDecoderFactory(new DefaultVideoDecoderFactory(egl().getEglBaseContext()))
            .createPeerConnectionFactory();
    }

    boolean active() {
        return "connecting".equals(phase) || "active".equals(phase) || "reconnecting".equals(phase);
    }

    @Nullable
    String callId() {
        Options now = o; // asked from the push thread too (CallMessagingService)
        return now == null ? null : now.callId;
    }

    /** A video call, or a voice call in which my camera is on: the phone's camera is part of it. */
    boolean isVideo() {
        return o != null && (o.video || camOn);
    }

    // ---------------------------------------------------------------------------------------
    // start
    // ---------------------------------------------------------------------------------------

    /** The page hands the call over once it was accepted. Returns an error code, or null. */
    @Nullable
    String start(Options opts) {
        // On air in a live: the camera and microphone are taken.
        NativeLive onAir = NativeLive.peek();
        if (onAir != null && onAir.isOpen()) return "busy";
        if (active()) return o != null && o.callId.equals(opts.callId) ? null : "busy";
        ensureFactory();
        reset();
        camWatch.begin();
        o = opts;
        phase = "connecting";
        micOn = true;
        camOn = opts.video;
        front = true;
        remoteMic = true;
        remoteCam = opts.video;
        remoteAway = false;
        heardPeer = "caller".equals(opts.role) && opts.peerDevice != null;

        // Communication mode and the phone's sound for the call (other apps' music pauses); the
        // page picks loudspeaker or earpiece once the call is on (callAudio), as for web calls.
        if (!holdsAudio) {
            CallAudio.begin(ctx, null);
            holdsAudio = true;
        }

        signal = new RealtimeSignal(opts.realtimeUrl, opts.anonKey, (opts.group ? "gcall-" : "call-") + opts.callId, opts.group ? "g" : "sig", new RealtimeSignal.Listener() {
            @Override
            public void onMessage(JSONObject sig) {
                received(sig);
            }

            @Override
            public void onJoined() {
                joined();
            }

            @Override
            public void onState(String state) {
                emit("signal-state", obj("state", state));
            }
        });
        signal.watchNetwork(ctx);
        signal.connect();

        makeTracks(opts.video);
        if (opts.group) {
            startGroupTimers(opts.callId);
            emitState();
            return null;
        }
        if (!makePeerConnection(opts)) return "pc-create-failed";
        emitState();
        final String id = opts.callId;
        if ("callee".equals(opts.role)) {
            // Say "accept" until the caller's offer arrives (a broadcast can get lost).
            repeat(1500, new int[] {0}, (n) -> {
                if (heardPeer || !"connecting".equals(phase)) return false;
                if (n > 8) {
                    finish("failed", true, "callee-no-offer");
                    return false;
                }
                send("accept", null, null);
                return true;
            }, id);
        } else {
            // Repeat our offer and candidates every 3 s until connected (lost broadcasts).
            repeat(3000, new int[] {0}, (n) -> {
                if (!"connecting".equals(phase)) return false;
                if (n > 8) {
                    finish("failed", true, "caller-no-connect");
                    return false;
                }
                resend();
                return true;
            }, id);
        }
        // Whatever happens, "connecting" ends: a callee that had heard the caller once had no limit.
        repeat(CONNECT_TIMEOUT_MS, new int[] {0}, (n) -> {
            if ("connecting".equals(phase)) finish("failed", true, "connect-timeout");
            return false;
        }, id);
        return null;
    }

    private interface Tick {
        boolean run(int n);
    }

    private void repeat(long ms, int[] count, Tick tick, String id) {
        Runnable r = new Runnable() {
            @Override
            public void run() {
                if (o == null || !o.callId.equals(id)) return;
                count[0]++;
                if (tick.run(count[0])) main.postDelayed(this, ms);
            }
        };
        repeats.add(r);
        main.postDelayed(r, ms);
    }

    private void joined() {
        if (o != null && o.group) {
            sendHello(null);
            return;
        }
        sendMedia();
        if (o != null && "callee".equals(o.role) && !heardPeer) send("accept", null, null);
        if (o != null && "caller".equals(o.role)) resend();
    }

    private void makeTracks(boolean withVideo) {
        MediaConstraints ac = new MediaConstraints();
        ac.optional.add(new MediaConstraints.KeyValuePair("googEchoCancellation", "true"));
        ac.optional.add(new MediaConstraints.KeyValuePair("googNoiseSuppression", "true"));
        ac.optional.add(new MediaConstraints.KeyValuePair("googAutoGainControl", "true"));
        ac.optional.add(new MediaConstraints.KeyValuePair("googHighpassFilter", "true"));
        audioSource = factory.createAudioSource(ac);
        audioTrack = factory.createAudioTrack("a0", audioSource);
        audioTrack.setEnabled(true);
        videoSource = factory.createVideoSource(false);
        videoSource.setVideoProcessor(VideoEffects.get(ctx).processor());
        videoTrack = factory.createVideoTrack("v0", videoSource);
        if (withVideo) startCamera();
    }

    /** Relay-only through Cloudflare TURN (nobody learns another member's IP address), one bundle. */
    private static PeerConnection.RTCConfiguration rtcConfig(Options opts) {
        PeerConnection.RTCConfiguration config = new PeerConnection.RTCConfiguration(opts.ice);
        config.iceTransportsType = PeerConnection.IceTransportsType.RELAY;
        config.bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE;
        config.rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE;
        config.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        config.continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY;
        return config;
    }

    private boolean makePeerConnection(Options opts) {
        pc = factory.createPeerConnection(rtcConfig(opts), this);
        if (pc == null) {
            finish("failed", true, "pc-create-failed");
            return false;
        }
        if ("caller".equals(opts.role)) {
            List<String> streams = Collections.singletonList("local");
            audioTx = pc.addTransceiver(audioTrack, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, streams));
            if (camOn) {
                videoTx = pc.addTransceiver(videoTrack, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, streams));
            } else {
                videoTx = pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, streams));
            }
            tuneSenders();
        }
        return true;
    }

    // ---------------------------------------------------------------------------------------
    // camera and microphone
    // ---------------------------------------------------------------------------------------

    private void startCamera() {
        if (capturing) return;
        if (capturer == null) {
            Camera2Enumerator cams = new Camera2Enumerator(ctx);
            String pick = CameraPick.any(cams.getDeviceNames(), cams::isFrontFacing, front);
            if (pick == null) return;
            // A phone with a camera on one side only: say which one it is (the front one is mirrored).
            front = cams.isFrontFacing(pick);
            capturer = cams.createCapturer(pick, camWatch);
            camWatch.reset();
            textures = SurfaceTextureHelper.create("politique-camera", egl().getEglBaseContext());
            capturer.initialize(textures, ctx, videoSource.getCapturerObserver());
        }
        try {
            // 720p at 30 images per second (540p on a 2 GB class phone, less when it is hot);
            // the camera picks its closest format.
            size.start(720);
            int[] at = size.now();
            capturer.startCapture(at[0], at[1], at[2]);
            capturing = true;
        } catch (Exception e) {
            capturing = false;
        }
        if (video != null) video.local(videoTrack, front);
    }

    /** The camera was taken away (CameraWatch): same capturer, capture started again. */
    private void restartCamera() {
        if (o == null || !camOn || capturer == null) return;
        try {
            capturer.stopCapture();
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
        capturing = false;
        startCamera();
    }

    /** The phone heated up or cooled down (CaptureSize): same camera, new size. */
    private void resizeCamera() {
        if (o == null || capturer == null || !capturing) return;
        int[] at = size.now();
        capturer.changeCaptureFormat(at[0], at[1], at[2]);
    }

    private void stopCamera() {
        size.stop();
        if (capturer != null && capturing) {
            try {
                capturer.stopCapture();
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }
        capturing = false;
        if (video != null) video.local(null, false);
    }

    /** The camera is let go of; startCamera opens one again. */
    private void dropCapturer() {
        if (capturer != null) {
            capturer.dispose();
            capturer = null;
        }
        capturing = false;
        if (textures != null) {
            textures.dispose();
            textures = null;
        }
    }

    void setCamera(boolean on, @Nullable Boolean wantFront) {
        if (o == null) return;
        boolean flip = wantFront != null && wantFront != front && capturer != null && capturing;
        // While it films, `front` follows the camera itself (onCameraSwitchDone): a refused switch
        // must not leave the picture mirrored the wrong way.
        if (wantFront != null && wantFront != front && !flip) {
            front = wantFront;
            // The camera is off: the other one is opened when it comes back on.
            dropCapturer();
        }
        camOn = on;
        if (on) {
            if (videoTx != null && videoTx.getSender().track() == null) videoTx.getSender().setTrack(videoTrack, false);
            for (GroupLink l : links.values()) if (l.videoTx != null) l.videoTx.getSender().setTrack(videoTrack, false);
            Camera2Enumerator cams = flip ? new Camera2Enumerator(ctx) : null;
            String other = flip ? CameraPick.side(cams.getDeviceNames(), cams::isFrontFacing, wantFront) : null;
            if (other != null) {
                capturer.switchCamera(new CameraVideoCapturer.CameraSwitchHandler() {
                    @Override
                    public void onCameraSwitchDone(boolean isFront) {
                        main.post(() -> {
                            front = isFront;
                            if (video != null) video.local(videoTrack, front);
                            emitState();
                        });
                    }

                    @Override
                    public void onCameraSwitchError(String error) {
                        main.post(NativeCallEngine.this::emitState);
                    }
                }, other);
            } else {
                startCamera();
            }
        } else {
            stopCamera();
            if (videoTx != null) videoTx.getSender().setTrack(null, false);
            for (GroupLink l : links.values()) if (l.videoTx != null) l.videoTx.getSender().setTrack(null, false);
        }
        if (o.group) tuneGroup();
        sendMedia();
        emitState();
        CallService.cameraChanged();
    }

    void setMic(boolean on) {
        micOn = on;
        if (audioTrack != null) audioTrack.setEnabled(on);
        sendMedia();
        emitState();
    }

    /** The app went to the background without Picture in Picture: the camera stops, say so. */
    void setAway(boolean away) {
        if (!active()) return;
        JSONObject d = obj("mic", micOn);
        put(d, "cam", camOn && !camWatch.down() && !away);
        if (away) put(d, "away", true);
        send("media", d, null);
    }

    void setSpeaker(boolean on) {
        PolitiqueShellPlugin.speaker((AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE), on);
        CallService.routeChanged(ctx);
    }

    // ---------------------------------------------------------------------------------------
    // signalling
    // ---------------------------------------------------------------------------------------

    void send(String k, @Nullable Object d, @Nullable String to) {
        if (o == null || signal == null) return;
        signal.send(message(k, d, to));
    }

    private JSONObject message(String k, @Nullable Object d, @Nullable String to) {
        JSONObject sig = obj("k", k);
        put(sig, "f", o.deviceId);
        put(sig, "u", o.userId);
        String t = to;
        if (o.group) {
            if (("hello".equals(k) || "desc".equals(k)) && o.me != null) put(sig, "p", o.me);
        } else if (t == null && o.peerDevice != null && ("desc".equals(k) || "cand".equals(k) || "media".equals(k) || "react".equals(k) || "upgrade".equals(k))) t = o.peerDevice;
        if (t != null) put(sig, "t", t);
        if (d != null) put(sig, "d", d);
        return sig;
    }

    private void sendMedia() {
        JSONObject d = obj("mic", micOn);
        // A camera that stopped is said to be off: "camera off" is true, a still picture is not.
        put(d, "cam", camOn && !camWatch.down());
        send("media", d, null);
    }

    /** A signal the page sends itself (reactions, the switch to a group call, "stall"). */
    void sendFromPage(String k, @Nullable JSONObject d) {
        send(k, d, null);
        // Asked three times for the other person's picture in vain: look for a new path too.
        if ("media".equals(k) && d != null && d.optInt("stall", 0) >= 3) restart();
    }

    /**
     * The other phone receives no picture from me although my camera is on (lib/call-watch.ts);
     * `n` is how many times it has asked. First what is most likely, then more.
     */
    private void pictureAsked(int n) {
        long now = System.currentTimeMillis();
        if (o == null || !camOn || !"active".equals(phase) || now - healedAt < 5000) return;
        healedAt = now;
        if (camWatch.retryNow()) return;
        // The camera works: its sender starts over, with a full picture first.
        if (videoTx != null) {
            if (videoTx.getSender().track() == null) videoTx.getSender().setTrack(videoTrack, false);
            setSending(false);
            main.postDelayed(() -> {
                setSending(true);
                tuneSenders();
            }, 200);
        }
        if (n == 2) restartCamera();
        if (n >= 3) restart();
    }

    private void setSending(boolean on) {
        if (pc == null || videoTx == null) return;
        org.webrtc.RtpParameters p = videoTx.getSender().getParameters();
        if (p == null) return;
        for (org.webrtc.RtpParameters.Encoding e : p.encodings) e.active = on;
        videoTx.getSender().setParameters(p);
    }

    void received(JSONObject sig) {
        if (o == null) return;
        String k = sig.optString("k", "");
        String f = sig.optString("f", "");
        if (k.isEmpty() || f.isEmpty() || f.equals(o.deviceId)) return;
        if (o.group) {
            receivedGroup(k, f, sig);
            return;
        }
        String t = sig.optString("t", "");
        if (!t.isEmpty() && !t.equals(o.deviceId)) {
            // The caller took the answer of another of my phones: this one stops.
            if ("taken".equals(k) && "callee".equals(o.role) && o.peerDevice == null) finish("answeredElsewhere", false, "taken-elsewhere");
            return;
        }
        // Only the device we talk to (the one that answered, or the caller's) may speak in the call.
        if (o.peerDevice != null && !f.equals(o.peerDevice)) {
            if ("caller".equals(o.role) && "accept".equals(k)) send("taken", null, f); // a second phone answered late
            return;
        }
        if (o.peerDevice == null) {
            if ("callee".equals(o.role) && "taken".equals(k)) {
                o.peerDevice = f;
                heardPeer = true;
                return;
            }
            if ("callee".equals(o.role) && "desc".equals(k)) o.peerDevice = f;
            if ("caller".equals(o.role) && "accept".equals(k)) o.peerDevice = f;
        }
        heardPeer = true;
        // The callee keeps saying "accept" until our offer reaches it: say "taken" again.
        if ("caller".equals(o.role) && "accept".equals(k)) send("taken", null, f);
        switch (k) {
            case "desc": {
                JSONObject d = sig.optJSONObject("d");
                if (d != null) onDescription(d);
                break;
            }
            case "cand": {
                JSONObject d = sig.optJSONObject("d");
                if (d != null) onCandidate(d);
                break;
            }
            case "hangup":
            case "decline":
            case "busy":
            case "cancel":
                finish("decline".equals(k) ? "declined" : "busy".equals(k) ? "busy" : "ended", false, "rx:" + k);
                break;
            case "media": {
                JSONObject d = sig.optJSONObject("d");
                if (d == null) d = new JSONObject();
                remoteMic = d.optBoolean("mic", true);
                remoteCam = d.optBoolean("cam", false);
                remoteAway = d.optBoolean("away", false);
                if (d.optInt("stall", 0) > 0) pictureAsked(d.optInt("stall", 0));
                emit("signal", sig);
                emitState();
                break;
            }
            default:
                // react, upgrade, accept/taken repeats: the page decides.
                emit("signal", sig);
        }
    }

    private JSONObject describe(SessionDescription d) {
        JSONObject j = obj("type", d.type.canonicalForm());
        put(j, "sdp", tuneOpus(d.description));
        return j;
    }

    private void onDescription(JSONObject d) {
        if (pc == null) return;
        String typeName = d.optString("type", "");
        String sdp = d.optString("sdp", "");
        if (typeName.isEmpty() || sdp.isEmpty()) return;
        final SessionDescription.Type type = SessionDescription.Type.fromCanonicalForm(typeName);
        final boolean polite = "callee".equals(o.role);
        boolean collision = type == SessionDescription.Type.OFFER && (makingOffer || pc.signalingState() != PeerConnection.SignalingState.STABLE);
        if (!polite && collision) return;
        // The same offer again: the caller missed our answer. Making another one would only confuse it.
        if (type == SessionDescription.Type.OFFER && answer != null && sdp.equals(answeredOffer)) {
            send("desc", describe(answer), null);
            for (JSONObject c : sentCandidates) send("cand", c, null);
            return;
        }
        final PeerConnection p = pc;
        p.setRemoteDescription(new Sdp() {
            @Override
            public void onSetSuccess() {
                main.post(() -> {
                    if (p != pc) return;
                    for (IceCandidate c : pendingCandidates) p.addIceCandidate(c);
                    pendingCandidates.clear();
                    if (type != SessionDescription.Type.OFFER) return;
                    if (polite && audioTx == null) fillSlots();
                    p.createAnswer(new Sdp() {
                        @Override
                        public void onCreateSuccess(SessionDescription answer) {
                            SessionDescription tuned = new SessionDescription(answer.type, tuneOpus(answer.description));
                            p.setLocalDescription(new Sdp() {
                                @Override
                                public void onSetSuccess() {
                                    main.post(() -> {
                                        if (p != pc) return; // this call ended meanwhile
                                        answeredOffer = sdp;
                                        NativeCallEngine.this.answer = tuned;
                                        send("desc", describe(tuned), null);
                                        // A repeated offer means the caller may have missed our earlier messages.
                                        for (JSONObject c : sentCandidates) send("cand", c, null);
                                    });
                                }
                            }, tuned);
                        }
                    }, new MediaConstraints());
                });
            }
        }, new SessionDescription(type, sdp));
    }

    /** Callee: our microphone and camera go into the slots the caller's offer created. */
    private void fillSlots() {
        if (pc == null) return;
        for (RtpTransceiver tx : pc.getTransceivers()) {
            if (tx.getMediaType() == MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO && audioTx == null) audioTx = tx;
            if (tx.getMediaType() == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO && videoTx == null) videoTx = tx;
        }
        List<String> streams = Collections.singletonList("local");
        if (audioTx != null) {
            audioTx.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_RECV);
            audioTx.getSender().setTrack(audioTrack, false);
            audioTx.getSender().setStreams(streams);
        }
        if (videoTx != null) {
            videoTx.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_RECV);
            videoTx.getSender().setTrack(camOn ? videoTrack : null, false);
            videoTx.getSender().setStreams(streams);
        }
        tuneSenders();
    }

    private void onCandidate(JSONObject d) {
        String sdp = d.optString("candidate", "");
        if (sdp.isEmpty()) return;
        IceCandidate c = new IceCandidate(d.optString("sdpMid", "0"), d.optInt("sdpMLineIndex", 0), sdp);
        if (pc == null || pc.getRemoteDescription() == null) {
            pendingCandidates.add(c);
            return;
        }
        pc.addIceCandidate(c);
    }

    private void makeOffer() {
        if (pc == null || o == null || !"caller".equals(o.role)) return;
        final PeerConnection p = pc;
        makingOffer = true;
        p.createOffer(new Sdp() {
            @Override
            public void onCreateSuccess(SessionDescription offer) {
                SessionDescription tuned = new SessionDescription(offer.type, tuneOpus(offer.description));
                p.setLocalDescription(new Sdp() {
                    @Override
                    public void onSetSuccess() {
                        main.post(() -> {
                            if (p != pc) return; // this call ended meanwhile
                            makingOffer = false;
                            send("desc", describe(tuned), null);
                        });
                    }

                    @Override
                    public void onSetFailure(String error) {
                        main.post(() -> {
                            if (p == pc) makingOffer = false;
                        });
                    }
                }, tuned);
            }

            @Override
            public void onCreateFailure(String error) {
                main.post(() -> {
                    if (p == pc) makingOffer = false;
                });
            }
        }, new MediaConstraints());
    }

    private void resend() {
        if (pc == null || o == null || !"caller".equals(o.role)) return;
        SessionDescription d = pc.getLocalDescription();
        if (pc.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER && d != null) send("desc", describe(d), null);
        for (JSONObject c : sentCandidates) send("cand", c, null);
    }

    /** Voice first (high priority, up to 96 kb/s), then HD video up to 2.5 Mb/s at 30 fps, "balanced". */
    private void tuneSenders() {
        try {
            if (audioTx != null) {
                RtpSender s = audioTx.getSender();
                RtpParameters p = s.getParameters();
                if (!p.encodings.isEmpty()) {
                    p.encodings.get(0).maxBitrateBps = 96_000;
                    p.encodings.get(0).networkPriority = 3; // RTCPriority high
                    p.encodings.get(0).bitratePriority = 4.0;
                }
                s.setParameters(p);
            }
            if (videoTx != null) {
                RtpSender s = videoTx.getSender();
                RtpParameters p = s.getParameters();
                if (!p.encodings.isEmpty()) {
                    p.encodings.get(0).maxBitrateBps = 2_500_000;
                    p.encodings.get(0).maxFramerate = 30;
                    p.encodings.get(0).networkPriority = 2; // medium
                }
                p.degradationPreference = RtpParameters.DegradationPreference.BALANCED;
                s.setParameters(p);
            }
        } catch (Exception ignored) {
            // the library's own limits apply then
        }
    }

    // ---------------------------------------------------------------------------------------
    // connection
    // ---------------------------------------------------------------------------------------

    private void connectionChanged(PeerConnection.PeerConnectionState state) {
        switch (state) {
            case CONNECTED:
                cancel(reconnectTimer);
                reconnectTimer = null;
                restartedAt = 0;
                cancel(giveUpTimer);
                giveUpTimer = null;
                if (startedAt == 0) startedAt = System.currentTimeMillis();
                phase = "active";
                tuneSenders();
                sendMedia();
                emitState();
                break;
            case DISCONNECTED:
            case FAILED:
                // Before the first connection too, a path that failed is looked for again.
                if ("connecting".equals(phase) && state == PeerConnection.PeerConnectionState.FAILED) restart();
                if (!"active".equals(phase) && !"reconnecting".equals(phase)) return;
                phase = "reconnecting";
                emitState();
                if (state == PeerConnection.PeerConnectionState.FAILED) restart();
                // A moment for the network (lift, tunnel, Wi-Fi to 4G), then keep looking for a new
                // path until it is back or we give up: one restart is not enough, its offer or the
                // answer can be lost (broadcasts are fire and forget) or sent while the network is
                // still gone. Every 3 s: the pending offer again, or a fresh restart every 8 s.
                if (reconnectTimer == null) {
                    final String id = o.callId;
                    reconnectTimer = new Runnable() {
                        @Override
                        public void run() {
                            if (o == null || !o.callId.equals(id) || !"reconnecting".equals(phase)) {
                                reconnectTimer = null;
                                return;
                            }
                            rescue();
                            main.postDelayed(this, 3000);
                        }
                    };
                    main.postDelayed(reconnectTimer, 4000);
                }
                if (giveUpTimer == null) {
                    giveUpTimer = () -> {
                        if ("reconnecting".equals(phase)) finish("failed", true, "reconnect-timeout");
                    };
                    main.postDelayed(giveUpTimer, 25_000);
                }
                break;
            default:
                break;
        }
    }

    private void restart() {
        if (pc == null || o == null || !"caller".equals(o.role)) return;
        restartedAt = System.currentTimeMillis();
        pc.restartIce();
    }

    /** Caller, while reconnecting: repeat a restart offer that got no answer, or restart again. */
    private void rescue() {
        if (pc == null || o == null || !"caller".equals(o.role)) return;
        if (makingOffer) return;
        if (pc.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER) {
            resend();
            return;
        }
        if (restartedAt == 0 || System.currentTimeMillis() - restartedAt >= 8000) restart();
    }

    private void cancel(@Nullable Runnable r) {
        if (r != null) main.removeCallbacks(r);
    }

    // ---------------------------------------------------------------------------------------
    // end
    // ---------------------------------------------------------------------------------------

    /** The page, the notification's "Hang up" or the other side ended the call. */
    void finish(String reason, boolean sendHangup, String site) {
        if (o == null || "ended".equals(phase) || "idle".equals(phase)) return;
        final JSONObject goodbye = sendHangup ? message(o.group ? "bye" : "hangup", null, null) : null;
        long duration = startedAt == 0 ? 0 : (System.currentTimeMillis() - startedAt) / 1000;
        String id = o.callId;
        phase = "ended";
        JSONObject e = obj("reason", reason);
        put(e, "site", site);
        put(e, "duration", duration);
        put(e, "callId", id);
        emit("ended", e);
        final RealtimeSignal s = signal;
        signal = null;
        // The goodbye leaves even when the channel is not open right now (RealtimeSignal.leave).
        if (s != null && goodbye != null) s.leave(goodbye);
        else if (s != null) main.post(s::close);
        teardown();
        CallService.stop(ctx);
        MainActivity.callOver();
    }

    /** The call is becoming a group call (lib/group-call.ts): stop this link without a hangup. */
    void detach() {
        if (o == null) return;
        phase = "ended";
        if (signal != null) signal.close();
        signal = null;
        teardown();
    }

    private void teardown() {
        for (Runnable r : repeats) main.removeCallbacks(r);
        repeats.clear();
        cancel(reconnectTimer);
        reconnectTimer = null;
        cancel(giveUpTimer);
        giveUpTimer = null;
        restartedAt = 0;
        answeredOffer = null;
        answer = null;
        healedAt = 0;
        stopCamera();
        if (pc != null) {
            pc.dispose();
            pc = null;
        }
        for (GroupLink l : links.values()) {
            l.pc.dispose();
            if (video != null) video.group(l.device, null);
        }
        links.clear();
        emptySince = 0;
        if (video != null) video.remote(null);
        remoteVideo = null;
        VideoEffects.get(ctx).clear();
        dropCapturer();
        if (videoTrack != null) videoTrack.dispose();
        videoTrack = null;
        if (videoSource != null) videoSource.dispose();
        videoSource = null;
        if (audioTrack != null) audioTrack.dispose();
        audioTrack = null;
        if (audioSource != null) audioSource.dispose();
        audioSource = null;
        audioTx = null;
        videoTx = null;
        if (holdsAudio) {
            holdsAudio = false;
            CallAudio.end(ctx);
        }
        o = null;
        startedAt = 0;
        phase = "idle";
    }

    private void reset() {
        teardown();
        pendingCandidates.clear();
        sentCandidates.clear();
        makingOffer = false;
    }

    // ---------------------------------------------------------------------------------------
    // page
    // ---------------------------------------------------------------------------------------

    /** Everything the page needs to show (or show again, after a reload) the call screen. */
    JSONObject snapshot() {
        JSONObject s = obj("version", VERSION);
        if (o == null) {
            put(s, "phase", "idle");
            return s;
        }
        put(s, "phase", phase);
        put(s, "callId", o.callId);
        put(s, "role", o.role);
        put(s, "video", o.video);
        put(s, "micOn", micOn);
        put(s, "camOn", camOn);
        put(s, "facing", front ? "user" : "environment");
        put(s, "remoteMic", remoteMic);
        put(s, "remoteCam", remoteCam);
        put(s, "remoteAway", remoteAway);
        put(s, "peerName", o.peerName);
        put(s, "deviceId", o.deviceId);
        if (o.peerDevice != null) put(s, "peerDevice", o.peerDevice);
        if (o.peerAvatar != null) put(s, "peerAvatar", o.peerAvatar);
        if (o.conversationId != null) put(s, "conversationId", o.conversationId);
        if (startedAt != 0) put(s, "startedAt", startedAt);
        if (o.group) {
            put(s, "group", true);
            org.json.JSONArray members = new org.json.JSONArray();
            for (GroupLink l : links.values()) {
                JSONObject m = obj("device", l.device);
                put(m, "peer", l.peer);
                put(m, "mic", l.mic);
                put(m, "cam", l.cam);
                put(m, "state", l.state.name().toLowerCase(java.util.Locale.ROOT));
                put(m, "level", l.level);
                put(m, "video", l.video != null);
                members.put(m);
            }
            put(s, "members", members);
        }
        return s;
    }

    interface StatsDone {
        void done(JSONObject stats);
    }

    void stats(StatsDone done) {
        if (o != null && o.group) {
            // The worst link decides the bars: that is the person most likely to freeze.
            List<PeerConnection> all = new ArrayList<>();
            for (GroupLink l : links.values()) all.add(l.pc);
            if (all.isEmpty()) {
                done.done(new JSONObject());
                return;
            }
            JSONObject[] worst = {null};
            int[] left = {all.size()};
            for (PeerConnection p : all) {
                read(p, (r) -> {
                    if (worst[0] == null || r.optLong("rtt", 0) > worst[0].optLong("rtt", 0)) worst[0] = r;
                    if (--left[0] == 0) done.done(worst[0]);
                });
            }
            return;
        }
        if (pc == null) {
            done.done(new JSONObject());
            return;
        }
        boolean down = camWatch.down();
        int restarts = camWatch.restarts();
        read(pc, (r) -> {
            if (down) put(r, "camDown", 1);
            if (restarts > 0) put(r, "camRestarts", restarts);
            done.done(r);
        });
    }

    /** Answers on the main thread. */
    private void read(PeerConnection p, StatsDone done) {
        p.getStats(report -> {
            JSONObject out = new JSONObject();
            long lost = 0, received = 0, inBytes = 0;
            for (RTCStats s : report.getStatsMap().values()) {
                Map<String, Object> v = s.getMembers();
                if ("candidate-pair".equals(s.getType()) && "succeeded".equals(String.valueOf(v.get("state"))) && Boolean.TRUE.equals(v.get("nominated"))) {
                    Object rtt = v.get("currentRoundTripTime");
                    if (rtt instanceof Number) put(out, "rtt", Math.round(((Number) rtt).doubleValue() * 1000));
                    Object b = v.get("availableOutgoingBitrate");
                    if (b instanceof Number) put(out, "outKbps", Math.round(((Number) b).doubleValue() / 1000));
                } else if ("inbound-rtp".equals(s.getType())) {
                    Object pl = v.get("packetsLost");
                    Object pr = v.get("packetsReceived");
                    Object br = v.get("bytesReceived");
                    if (pl instanceof Number) lost += ((Number) pl).longValue();
                    if (pr instanceof Number) received += ((Number) pr).longValue();
                    if (br instanceof Number) inBytes += ((Number) br).longValue();
                    if ("video".equals(String.valueOf(v.get("kind")))) {
                        Object w = v.get("frameWidth");
                        Object h = v.get("frameHeight");
                        Object fps = v.get("framesPerSecond");
                        if (w instanceof Number) put(out, "width", ((Number) w).intValue());
                        if (h instanceof Number) put(out, "height", ((Number) h).intValue());
                        if (fps instanceof Number) put(out, "fps", Math.round(((Number) fps).doubleValue()));
                        if (v.get("framesDecoded") instanceof Number) put(out, "frames", ((Number) v.get("framesDecoded")).longValue());
                        if (v.get("freezeCount") instanceof Number) put(out, "freezes", ((Number) v.get("freezeCount")).longValue());
                    }
                } else if ("outbound-rtp".equals(s.getType()) && "video".equals(String.valueOf(v.get("kind")))) {
                    if (v.get("framesPerSecond") instanceof Number) put(out, "outFps", Math.round(((Number) v.get("framesPerSecond")).doubleValue()));
                    if (v.get("frameWidth") instanceof Number) put(out, "outWidth", ((Number) v.get("frameWidth")).intValue());
                }
            }
            put(out, "lost", lost);
            put(out, "received", received);
            put(out, "inBytes", inBytes);
            put(out, "at", System.currentTimeMillis());
            main.post(() -> done.done(out));
        });
    }

    @Nullable
    VideoTrack remoteVideo() {
        return remoteVideo;
    }

    /** Group calls: the pictures received now, per member (device id), for a screen built during the call. */
    Map<String, VideoTrack> groupVideos() {
        Map<String, VideoTrack> out = new java.util.LinkedHashMap<>();
        for (GroupLink l : links.values()) if (l.video != null) out.put(l.device, l.video);
        return out;
    }

    @Nullable
    VideoTrack localVideo() {
        return camOn && capturing ? videoTrack : null;
    }

    boolean frontCamera() {
        return front;
    }

    private void emitState() {
        emit("state", snapshot());
    }

    private void emit(String name, JSONObject data) {
        if (events != null) events.emit(name, data);
    }

    private static JSONObject obj(String k, Object v) {
        JSONObject j = new JSONObject();
        put(j, k, v);
        return j;
    }

    private static void put(JSONObject j, String k, Object v) {
        try {
            j.put(k, v);
        } catch (Exception ignored) {
            // never thrown for these values
        }
    }

    // ---------------------------------------------------------------------------------------
    // SDP
    // ---------------------------------------------------------------------------------------

    /** Same as lib/call-sdp.ts tuneOpus: Opus full band, up to 96 kb/s, in-band FEC, mono. */
    static String tuneOpus(String sdp) {
        String[] lines = sdp.split("\r\n", -1);
        String pt = null;
        for (String line : lines) {
            String l = line.toLowerCase();
            if (l.startsWith("a=rtpmap:") && l.contains(" opus/48000")) {
                pt = line.substring("a=rtpmap:".length()).split(" ")[0];
                break;
            }
        }
        if (pt == null || pt.isEmpty()) return sdp;
        String[][] want = {{"minptime", "10"}, {"useinbandfec", "1"}, {"stereo", "0"}, {"maxplaybackrate", "48000"}, {"maxaveragebitrate", "96000"}};
        List<String> out = new ArrayList<>();
        boolean found = false;
        String prefix = "a=fmtp:" + pt + " ";
        for (String line : lines) {
            if (line.startsWith(prefix)) {
                found = true;
                List<String[]> params = new ArrayList<>();
                for (String part : line.substring(prefix.length()).split(";")) {
                    String[] kv = part.trim().split("=", 2);
                    if (kv.length == 2) params.add(kv);
                }
                for (String[] w : want) {
                    boolean set = false;
                    for (String[] p : params) {
                        if (p[0].equals(w[0])) {
                            p[1] = w[1];
                            set = true;
                        }
                    }
                    if (!set) params.add(new String[] {w[0], w[1]});
                }
                StringBuilder b = new StringBuilder(prefix);
                for (int i = 0; i < params.size(); i++) b.append(i == 0 ? "" : ";").append(params.get(i)[0]).append('=').append(params.get(i)[1]);
                out.add(b.toString());
            } else {
                out.add(line);
            }
        }
        if (!found) {
            for (int i = 0; i < out.size(); i++) {
                if (out.get(i).startsWith("a=rtpmap:" + pt + " ")) {
                    StringBuilder b = new StringBuilder(prefix);
                    for (int j = 0; j < want.length; j++) b.append(j == 0 ? "" : ";").append(want[j][0]).append('=').append(want[j][1]);
                    out.add(i + 1, b.toString());
                    break;
                }
            }
        }
        return String.join("\r\n", out);
    }

    // ---------------------------------------------------------------------------------------
    // group calls (same pairs and messages as lib/group-call.ts, so web and app phones mix)
    // ---------------------------------------------------------------------------------------

    /** One link of a group call: this phone and one other. The smaller device id makes the offers. */
    private final class GroupLink implements PeerConnection.Observer {
        final String device;
        JSONObject peer;
        PeerConnection pc;
        final boolean polite;
        boolean makingOffer;
        final List<IceCandidate> pending = new ArrayList<>();
        final List<JSONObject> sent = new ArrayList<>();
        RtpTransceiver audioTx;
        RtpTransceiver videoTx;
        PeerConnection.PeerConnectionState state = PeerConnection.PeerConnectionState.NEW;
        long failedAt;
        final long createdAt = System.currentTimeMillis();
        boolean mic = true;
        boolean cam;
        double level;
        VideoTrack video;

        GroupLink(String device, JSONObject peer, boolean polite) {
            this.device = device;
            this.peer = peer;
            this.polite = polite;
        }

        private boolean current() {
            return links.get(device) == this;
        }

        @Override public void onSignalingChange(PeerConnection.SignalingState s) {}
        @Override public void onIceConnectionChange(PeerConnection.IceConnectionState s) {}
        @Override public void onIceConnectionReceivingChange(boolean b) {}
        @Override public void onIceGatheringChange(PeerConnection.IceGatheringState s) {}
        @Override public void onIceCandidatesRemoved(IceCandidate[] candidates) {}
        @Override public void onAddStream(MediaStream stream) {}
        @Override public void onRemoveStream(MediaStream stream) {}
        @Override public void onDataChannel(DataChannel dc) {}
        @Override public void onAddTrack(RtpReceiver receiver, MediaStream[] streams) {}

        @Override
        public void onIceCandidate(IceCandidate candidate) {
            JSONObject c = obj("candidate", candidate.sdp);
            put(c, "sdpMLineIndex", candidate.sdpMLineIndex);
            put(c, "sdpMid", candidate.sdpMid == null ? "0" : candidate.sdpMid);
            main.post(() -> {
                if (!current()) return;
                sent.add(c);
                send("cand", c, device);
            });
        }

        @Override
        public void onRenegotiationNeeded() {
            main.post(() -> groupOffer(this));
        }

        @Override
        public void onConnectionChange(PeerConnection.PeerConnectionState s) {
            main.post(() -> {
                if (current()) groupStateChanged(this, s);
            });
        }

        @Override
        public void onTrack(RtpTransceiver transceiver) {
            MediaStreamTrack t = transceiver.getReceiver().track();
            if (!(t instanceof VideoTrack)) return;
            main.post(() -> {
                if (!current()) return;
                this.video = (VideoTrack) t;
                if (NativeCallEngine.this.video != null) NativeCallEngine.this.video.group(device, this.video);
                emitState();
            });
        }
    }

    private void sendHello(@Nullable String to) {
        JSONObject d = obj("mic", micOn);
        put(d, "cam", camOn && !camWatch.down());
        send("hello", d, to);
    }

    /** Hello again a few times, repeat pending offers and candidates, drop silent members, read who talks. */
    private void startGroupTimers(String id) {
        repeat(3000, new int[] {0}, (n) -> {
            if (n <= 6) sendHello(null);
            for (GroupLink l : links.values()) {
                if (l.state == PeerConnection.PeerConnectionState.CONNECTED) continue;
                SessionDescription d = l.pc.getLocalDescription();
                if (!l.polite && l.pc.signalingState() == PeerConnection.SignalingState.HAVE_LOCAL_OFFER && d != null) send("desc", describe(d), l.device);
                for (JSONObject c : l.sent) send("cand", c, l.device);
            }
            dropDead();
            return true;
        }, id);
        repeat(600, new int[] {0}, (n) -> {
            readLevels();
            return true;
        }, id);
    }

    private void receivedGroup(String k, String f, JSONObject sig) {
        String t = sig.optString("t", "");
        if (!t.isEmpty() && !t.equals(o.deviceId)) return;
        // My own other phone: the page handles "answered elsewhere" while ringing.
        if (o.userId.equals(sig.optString("u", ""))) return;
        JSONObject peer = sig.optJSONObject("p");
        JSONObject d = sig.optJSONObject("d");
        switch (k) {
            case "hello": {
                boolean fresh = !links.containsKey(f);
                GroupLink l = link(f, peer);
                if (l != null && d != null) {
                    l.mic = d.optBoolean("mic", true);
                    l.cam = d.optBoolean("cam", false);
                }
                // Answer a broadcast hello so the newcomer learns about this phone too.
                if (fresh && t.isEmpty()) sendHello(f);
                emitState();
                break;
            }
            case "bye":
                drop(f);
                break;
            case "desc":
                if (d != null) groupDescription(f, d, peer);
                break;
            case "cand": {
                GroupLink l = links.get(f);
                if (l == null || d == null) return;
                String sdp = d.optString("candidate", "");
                if (sdp.isEmpty()) return;
                IceCandidate c = new IceCandidate(d.optString("sdpMid", "0"), d.optInt("sdpMLineIndex", 0), sdp);
                if (l.pc.getRemoteDescription() == null) l.pending.add(c);
                else l.pc.addIceCandidate(c);
                break;
            }
            case "media": {
                GroupLink l = links.get(f);
                if (l == null || d == null) return;
                l.mic = d.optBoolean("mic", true);
                l.cam = d.optBoolean("cam", false);
                emitState();
                break;
            }
            case "react": {
                GroupLink l = links.get(f);
                if (l == null) return;
                put(sig, "p", l.peer);
                emit("signal", sig);
                break;
            }
            default:
                break;
        }
    }

    @Nullable
    private GroupLink link(String device, @Nullable JSONObject peer) {
        GroupLink have = links.get(device);
        if (have != null) {
            if (peer != null) have.peer = peer;
            return have;
        }
        if (peer == null || o == null || links.size() >= GROUP_MAX - 1) return null;
        GroupLink l = new GroupLink(device, peer, o.deviceId.compareTo(device) > 0);
        PeerConnection p = factory.createPeerConnection(rtcConfig(o), l);
        if (p == null) return null;
        l.pc = p;
        links.put(device, l);
        emptySince = 0;
        if (!l.polite) {
            List<String> streams = Collections.singletonList("local");
            l.audioTx = p.addTransceiver(audioTrack, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, streams));
            if (camOn) l.videoTx = p.addTransceiver(videoTrack, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, streams));
            else l.videoTx = p.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, new RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_RECV, streams));
        }
        return l;
    }

    private void groupOffer(GroupLink l) {
        if (l.polite || links.get(l.device) != l) return;
        l.makingOffer = true;
        l.pc.createOffer(new Sdp() {
            @Override
            public void onCreateSuccess(SessionDescription offer) {
                SessionDescription tuned = new SessionDescription(offer.type, tuneOpus(offer.description));
                l.pc.setLocalDescription(new Sdp() {
                    @Override
                    public void onSetSuccess() {
                        main.post(() -> {
                            l.makingOffer = false;
                            if (links.get(l.device) != l) return; // they left meanwhile
                            send("desc", describe(tuned), l.device);
                        });
                    }

                    @Override
                    public void onSetFailure(String error) {
                        main.post(() -> l.makingOffer = false);
                    }
                }, tuned);
            }

            @Override
            public void onCreateFailure(String error) {
                main.post(() -> l.makingOffer = false);
            }
        }, new MediaConstraints());
    }

    private void groupDescription(String f, JSONObject d, @Nullable JSONObject peer) {
        GroupLink l = link(f, peer);
        String typeName = d.optString("type", "");
        String sdp = d.optString("sdp", "");
        if (l == null || typeName.isEmpty() || sdp.isEmpty()) return;
        SessionDescription.Type type = SessionDescription.Type.fromCanonicalForm(typeName);
        boolean collision = type == SessionDescription.Type.OFFER && (l.makingOffer || l.pc.signalingState() != PeerConnection.SignalingState.STABLE);
        if (!l.polite && collision) return;
        l.pc.setRemoteDescription(new Sdp() {
            @Override
            public void onSetSuccess() {
                main.post(() -> {
                    if (links.get(f) != l) return;
                    for (IceCandidate c : l.pending) l.pc.addIceCandidate(c);
                    l.pending.clear();
                    if (type != SessionDescription.Type.OFFER) return;
                    if (l.audioTx == null) fillGroup(l);
                    l.pc.createAnswer(new Sdp() {
                        @Override
                        public void onCreateSuccess(SessionDescription answer) {
                            SessionDescription tuned = new SessionDescription(answer.type, tuneOpus(answer.description));
                            l.pc.setLocalDescription(new Sdp() {
                                @Override
                                public void onSetSuccess() {
                                    main.post(() -> {
                                        if (links.get(f) != l) return; // they left meanwhile
                                        send("desc", describe(tuned), f);
                                        for (JSONObject c : l.sent) send("cand", c, f);
                                    });
                                }
                            }, tuned);
                        }
                    }, new MediaConstraints());
                });
            }
        }, new SessionDescription(type, sdp));
    }

    /** Polite side: my microphone and camera go into the slots the other phone's offer created. */
    private void fillGroup(GroupLink l) {
        for (RtpTransceiver tx : l.pc.getTransceivers()) {
            if (tx.getMediaType() == MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO && l.audioTx == null) l.audioTx = tx;
            if (tx.getMediaType() == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO && l.videoTx == null) l.videoTx = tx;
        }
        List<String> streams = Collections.singletonList("local");
        if (l.audioTx != null) {
            l.audioTx.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_RECV);
            l.audioTx.getSender().setTrack(audioTrack, false);
            l.audioTx.getSender().setStreams(streams);
        }
        if (l.videoTx != null) {
            l.videoTx.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_RECV);
            l.videoTx.getSender().setTrack(camOn ? videoTrack : null, false);
            l.videoTx.getSender().setStreams(streams);
        }
        tuneGroup();
    }

    private void groupStateChanged(GroupLink l, PeerConnection.PeerConnectionState s) {
        l.state = s;
        if (s == PeerConnection.PeerConnectionState.CONNECTED) {
            l.failedAt = 0;
            if (!"active".equals(phase)) {
                phase = "active";
                if (startedAt == 0) startedAt = System.currentTimeMillis();
            }
            tuneGroup();
        } else if (s == PeerConnection.PeerConnectionState.DISCONNECTED || s == PeerConnection.PeerConnectionState.FAILED) {
            if (l.failedAt == 0) l.failedAt = System.currentTimeMillis();
            if (!l.polite) l.pc.restartIce();
        }
        emitState();
    }

    /** Shares the upload between links: 2.5 Mb/s for one other person, less (and smaller) for more. */
    private void tuneGroup() {
        int n = Math.max(1, links.size());
        int video = Math.max(300_000, Math.min(2_500_000, 2_600_000 / n));
        double scale = n >= 4 ? 2 : n >= 2 ? 1.5 : 1;
        for (GroupLink l : links.values()) {
            try {
                if (l.audioTx != null) {
                    RtpSender s = l.audioTx.getSender();
                    RtpParameters p = s.getParameters();
                    if (!p.encodings.isEmpty()) {
                        p.encodings.get(0).maxBitrateBps = 64_000;
                        p.encodings.get(0).networkPriority = 3;
                    }
                    s.setParameters(p);
                }
                if (l.videoTx != null) {
                    RtpSender s = l.videoTx.getSender();
                    RtpParameters p = s.getParameters();
                    if (!p.encodings.isEmpty()) {
                        p.encodings.get(0).maxBitrateBps = video;
                        p.encodings.get(0).maxFramerate = n >= 4 ? 20 : 30;
                        p.encodings.get(0).scaleResolutionDownBy = scale;
                        p.encodings.get(0).networkPriority = 2;
                    }
                    p.degradationPreference = RtpParameters.DegradationPreference.BALANCED;
                    s.setParameters(p);
                }
            } catch (Exception ignored) {
                // the library's own limits apply then
            }
        }
    }

    private void readLevels() {
        for (GroupLink l : new ArrayList<>(links.values())) {
            l.pc.getStats(report -> {
                double level = 0;
                for (RTCStats st : report.getStatsMap().values()) {
                    if (!"inbound-rtp".equals(st.getType())) continue;
                    Map<String, Object> v = st.getMembers();
                    Object a = v.get("audioLevel");
                    if ("audio".equals(String.valueOf(v.get("kind"))) && a instanceof Number) level = ((Number) a).doubleValue();
                }
                final double lv = level;
                main.post(() -> {
                    if (links.get(l.device) != l) return;
                    boolean changed = (lv > 0.04) != (l.level > 0.04);
                    l.level = lv;
                    if (changed) emitState();
                });
            });
        }
    }

    private void dropDead() {
        long now = System.currentTimeMillis();
        for (GroupLink l : new ArrayList<>(links.values())) {
            if (l.failedAt != 0 && now - l.failedAt > 20_000) drop(l.device);
            // Never connected within 40 s: they left (or lost the network) without a goodbye.
            else if (l.state != PeerConnection.PeerConnectionState.CONNECTED && l.failedAt == 0 && now - l.createdAt > 40_000) drop(l.device);
        }
        // Nobody left for a while (and the page did not end it, e.g. it is reloading): end the call.
        if (links.isEmpty()) {
            if (emptySince == 0) emptySince = now;
            if (now - emptySince > 50_000) finish("ended", true, "group-empty");
        }
    }

    private void drop(String device) {
        GroupLink l = links.remove(device);
        if (l == null) return;
        l.pc.dispose();
        if (video != null) video.group(device, null);
        tuneGroup();
        emitState();
    }

    // ---------------------------------------------------------------------------------------
    // PeerConnection.Observer (WebRTC threads: hop to the main thread)
    // ---------------------------------------------------------------------------------------

    @Override
    public void onSignalingChange(PeerConnection.SignalingState s) {}

    @Override
    public void onIceConnectionChange(PeerConnection.IceConnectionState s) {}

    @Override
    public void onIceConnectionReceivingChange(boolean b) {}

    @Override
    public void onIceGatheringChange(PeerConnection.IceGatheringState s) {}

    @Override
    public void onIceCandidate(IceCandidate candidate) {
        JSONObject c = obj("candidate", candidate.sdp);
        put(c, "sdpMLineIndex", candidate.sdpMLineIndex);
        put(c, "sdpMid", candidate.sdpMid == null ? "0" : candidate.sdpMid);
        final PeerConnection p = pc;
        main.post(() -> {
            if (p != pc) return;
            sentCandidates.add(c);
            send("cand", c, null);
        });
    }

    @Override
    public void onIceCandidatesRemoved(IceCandidate[] candidates) {}

    @Override
    public void onAddStream(MediaStream stream) {}

    @Override
    public void onRemoveStream(MediaStream stream) {}

    @Override
    public void onDataChannel(DataChannel dc) {}

    @Override
    public void onRenegotiationNeeded() {
        main.post(this::makeOffer);
    }

    @Override
    public void onConnectionChange(PeerConnection.PeerConnectionState state) {
        // A late report from a call that just ended must not touch the next one, or leave the engine
        // "on a call" with none (every later call would then be refused as busy).
        final PeerConnection p = pc;
        main.post(() -> {
            if (o != null && p != null && p == pc) connectionChanged(state);
        });
    }

    @Override
    public void onTrack(RtpTransceiver transceiver) {
        MediaStreamTrack t = transceiver.getReceiver().track();
        if (!(t instanceof VideoTrack)) return;
        final PeerConnection p = pc;
        main.post(() -> {
            if (p == null || p != pc) return;
            remoteVideo = (VideoTrack) t;
            if (video != null) video.remote(remoteVideo);
        });
    }

    @Override
    public void onAddTrack(RtpReceiver receiver, MediaStream[] streams) {}

    /** SdpObserver with nothing to do by default. */
    private abstract static class Sdp implements SdpObserver {
        @Override
        public void onCreateSuccess(SessionDescription d) {}

        @Override
        public void onSetSuccess() {}

        @Override
        public void onCreateFailure(String error) {}

        @Override
        public void onSetFailure(String error) {}
    }
}
