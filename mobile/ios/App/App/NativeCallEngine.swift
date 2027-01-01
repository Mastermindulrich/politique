import AVFoundation
import Foundation
import UIKit
import WebRTC

/// One-to-one calls run by the app itself, like WhatsApp: WebRTC, camera, microphone and the call's
/// signalling live here, owned by CallKit, not in the web page. The page (app/components/call/) only
/// rings, shows the call screen and sends commands; it can reload, run out of memory or be left
/// for another app, and the call goes on. See docs/native-calls.md.
///
/// Same wire protocol and media settings as the page's engine (lib/call-session.ts), so a phone on
/// this engine and a browser on the web engine call each other: relay-only ICE through Cloudflare
/// TURN, perfect negotiation (the callee is polite, the caller makes the offers), Opus up to
/// 96 kb/s with in-band FEC, HD video 720p30 (up to 1080p) capped at 2.5 Mb/s, "balanced".
final class NativeCallEngine: NSObject {
    static let shared = NativeCallEngine()

    /// Bumped when the page/engine contract changes (lib/native-rtc.ts reads it).
    static let version = 1

    struct Options {
        let callId: String
        let role: String // "caller" | "callee"
        let deviceId: String
        let userId: String
        var peerDevice: String?
        let video: Bool
        let ice: [RTCIceServer]
        let realtimeURL: String
        let anonKey: String
        let peerName: String
        let peerAvatar: String?
        let conversationId: String?
        /// A group call (lib/group-call.ts): channel gcall-<id>, every phone linked to every other.
        var group: Bool = false
        /// My profile {id, display_name, handle, avatar_url}: group "hello"/"desc" carry it.
        var me: [String: Any]? = nil
    }

    /// One link of a group call: this phone and one other, perfect negotiation, the phone with the
    /// smaller device id makes the offers (the same pairs as lib/group-call.ts, so web and app mix).
    final class GroupLink {
        let device: String
        var peer: [String: Any]
        let pc: RTCPeerConnection
        let polite: Bool
        var makingOffer = false
        var pending: [RTCIceCandidate] = []
        var sent: [[String: Any]] = []
        var audioTx: RTCRtpTransceiver?
        var videoTx: RTCRtpTransceiver?
        var state: RTCPeerConnectionState = .new
        var failedAt: Date?
        let createdAt = Date()
        var mic = true
        var cam = false
        var level: Double = 0
        var video: RTCVideoTrack?

        init(device: String, peer: [String: Any], pc: RTCPeerConnection, polite: Bool) {
            self.device = device
            self.peer = peer
            self.pc = pc
            self.polite = polite
        }
    }

    static let groupMax = 8
    static let connectTimeout: TimeInterval = 30

    enum Phase: String { case idle, connecting, active, reconnecting, ended }

    /// Events for the page: name + data (PolitiqueRTCPlugin forwards them as "rtc" events).
    var onEvent: ((String, [String: Any]) -> Void)?

    private(set) var options: Options?
    private(set) var phase: Phase = .idle
    private(set) var startedAt: Date?
    private(set) var micOn = true
    private(set) var camOn = false
    private(set) var facing: AVCaptureDevice.Position = .front
    private(set) var remoteMic = true
    private(set) var remoteCam = false
    private(set) var remoteAway = false

    lazy var factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        return RTCPeerConnectionFactory(encoderFactory: RTCDefaultVideoEncoderFactory(), decoderFactory: RTCDefaultVideoDecoderFactory())
    }()

    private var pc: RTCPeerConnection?
    private var signal: RealtimeSignal?
    private var audioTrack: RTCAudioTrack?
    private var videoSource: RTCVideoSource?
    private var videoTrack: RTCVideoTrack?
    private var capturer: RTCCameraVideoCapturer?
    /// Video effects, between the camera and `videoSource`.
    private var effects: RTCVideoCapturerDelegate?
    /// Brings the camera back when iOS or another app took it, and tells the other side meanwhile.
    private lazy var camWatch = CameraWatch(
        wanted: { [weak self] in self.map { $0.active && $0.camOn && $0.capturer != nil } ?? false },
        allowed: { [weak self] in self?.cameraKeepsRunning == true || UIApplication.shared.applicationState != .background },
        restart: { [weak self] in self?.restartCamera() },
        changed: { [weak self] in self?.sendMedia() })
    /// The caller's offer we already answered, and the answer: a repeated offer gets the same one back.
    private var answered: (offer: String, answer: RTCSessionDescription)?
    private var healedAt = Date.distantPast
    private(set) var remoteVideo: RTCVideoTrack?
    private var audioTx: RTCRtpTransceiver?
    private var videoTx: RTCRtpTransceiver?
    private var makingOffer = false
    private var ignoreOffer = false
    private var pendingCandidates: [RTCIceCandidate] = []
    private var sentCandidates: [[String: Any]] = []
    private var timers: [Timer] = []
    private var reconnectTimer: Timer?
    private var giveUpTimer: Timer?
    /// Sent "accept" (callee) / our offer (caller) again until the other side is heard from.
    private var heardPeer = false
    private var links: [String: GroupLink] = [:]
    private var emptySince: Date?
    /// When the caller last asked for a new path (ICE restart), nil when none in this drop.
    private var restartedAt: Date?
    /// Loudspeaker (true) or not (false) as the member chose; nil until they choose.
    private var speakerChoice: Bool?
    /// CallKit did not take the call: the engine opened the audio session itself and must close it.
    private var ownsAudio = false
    /// The camera size this phone can carry at its present heat.
    private lazy var heat = CaptureHeat { [weak self] in self?.heatChanged() }
    private var isGroup: Bool { options?.group == true }
    fileprivate var cameraDown: Bool { camWatch.down }
    /// Group calls: each member's picture (device id, track or nil when it goes).
    var onGroupVideo: ((String, RTCVideoTrack?) -> Void)?

    /// Video views follow these (NativeCallVideo).
    var onRemoteVideo: ((RTCVideoTrack?) -> Void)?
    var onLocalVideo: ((RTCVideoTrack?, Bool) -> Void)?

    private override init() {
        super.init()
        RTCAudioSession.sharedInstance().useManualAudio = true
        RTCAudioSession.sharedInstance().isAudioEnabled = false
        let nc = NotificationCenter.default
        nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in self?.appMoved(background: true) }
        nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in self?.appMoved(background: false) }
        nc.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] n in self?.routeChanged(n) }
    }

    /// Set once the camera runs with iOS 16+ multitasking access (Picture in Picture, other apps).
    private var cameraKeepsRunning = false

    /// Leaving the app. With multitasking camera access (iOS 16+, voip background mode) the camera
    /// keeps sending, as in FaceTime: nothing changes for the other side. Without it, iOS pauses the
    /// camera, so the other side is told "video paused" instead of seeing a frozen picture.
    private func appMoved(background: Bool) {
        guard active, camOn, !cameraKeepsRunning else { return }
        setAway(background)
    }

    var active: Bool { phase == .connecting || phase == .active || phase == .reconnecting }

    // MARK: start

    /// The page hands the call over once it was accepted (callee) or the other side accepted (caller).
    func start(_ o: Options) -> String? {
        dispatchPrecondition(condition: .onQueue(.main))
        // On air in a live: the camera and microphone are taken.
        if NativeLive.shared.open { return "busy" }
        if active {
            if options?.callId == o.callId { return nil } // the page asked twice (reload): keep going
            return "busy"
        }
        guard let uuid = UUID(uuidString: o.callId) else { return "bad-call-id" }
        // The app opens the microphone (and camera) itself: without the permission the page asks for it
        // and runs the call, or says what is missing. Checked before CallKit hears of the call.
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized,
              !o.video || AVCaptureDevice.authorizationStatus(for: .video) == .authorized else { return "permission" }
        let channel = o.group ? "gcall-\(o.callId)" : "call-\(o.callId)"
        guard let s = RealtimeSignal(realtimeURL: o.realtimeURL, anonKey: o.anonKey, channel: channel, event: o.group ? "g" : "sig") else { return "bad-realtime-url" }
        reset()
        options = o
        phase = .connecting
        micOn = true
        camOn = o.video
        facing = .front
        remoteMic = true
        remoteCam = o.video
        remoteAway = false
        speakerChoice = nil
        heardPeer = o.role == "caller" && o.peerDevice != nil

        // CallKit owns every call (outgoing and answered-in-the-app too): the system knows we are
        // on a call (audio priority, Bluetooth, lock screen, a GSM call arriving), and ending it
        // anywhere (Dynamic Island, headset, the page) goes through one path. The sound is set up
        // first: CallKit opens the session with whatever is configured at that moment.
        configureAudio()
        CallManager.shared.adoptNativeCall(uuid: uuid, callId: o.callId, name: o.peerName, video: o.video)
        // Answered on the CallKit screen: the audio session was handed over before we started.
        if CallManager.shared.audioActive {
            RTCAudioSession.sharedInstance().isAudioEnabled = true
        }
        UIApplication.shared.isIdleTimerDisabled = o.video

        signal = s
        s.onMessage = { [weak self] sig in self?.received(sig) }
        s.onState = { [weak self] st in self?.emit("signal-state", ["state": st]) }
        s.onJoined = { [weak self] in self?.onJoined() }
        s.connect()

        makeTracks(video: o.video)
        if o.group {
            startGroupTimers(o)
            emitState()
            return nil
        }
        makePeerConnection(o)
        emitState()
        if o.role == "callee" {
            // Say "accept" until the caller's offer arrives (a broadcast can get lost).
            var tries = 0
            repeatEvery(1.5) { [weak self] t in
                guard let self = self, self.options?.callId == o.callId else { t.invalidate(); return }
                if self.heardPeer || self.phase != .connecting { t.invalidate(); return }
                tries += 1
                if tries > 8 { t.invalidate(); self.finish(reason: "failed", sendHangup: true, site: "callee-no-offer"); return }
                self.send("accept")
            }
        } else {
            // Repeat our offer and candidates every 3 s until connected (lost broadcasts).
            var n = 0
            repeatEvery(3) { [weak self] t in
                guard let self = self, self.options?.callId == o.callId else { t.invalidate(); return }
                if self.phase != .connecting { t.invalidate(); return }
                n += 1
                if n > 8 { t.invalidate(); self.finish(reason: "failed", sendHangup: true, site: "caller-no-connect"); return }
                self.resend()
            }
        }
        // Whatever happens, "connecting" ends: a callee that had heard the caller once had no limit.
        repeatEvery(NativeCallEngine.connectTimeout) { [weak self] t in
            t.invalidate()
            guard let self = self, self.options?.callId == o.callId, self.phase == .connecting else { return }
            self.finish(reason: "failed", sendHangup: true, site: "connect-timeout")
        }
        return nil
    }

    private func onJoined() {
        if isGroup {
            sendHello(to: nil)
            return
        }
        // Our mic/camera state, then (callee) the first "accept" without waiting for the timer.
        sendMedia()
        if options?.role == "callee", !heardPeer { send("accept") }
        if options?.role == "caller" { resend() }
    }

    private func makeTracks(video: Bool) {
        let ac = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: [
            "googEchoCancellation": "true", "googNoiseSuppression": "true", "googAutoGainControl": "true", "googHighpassFilter": "true",
        ])
        let a = factory.audioTrack(with: factory.audioSource(with: ac), trackId: "a0")
        a.isEnabled = true
        audioTrack = a
        let src = factory.videoSource()
        videoSource = src
        videoTrack = factory.videoTrack(with: src, trackId: "v0")
        let through = VideoEffects.shared.link(to: src)
        effects = through
        camWatch.next = through
        capturer = RTCCameraVideoCapturer(delegate: camWatch)
        if video { startCamera() }
    }

    /// Relay-only through Cloudflare TURN (nobody learns another member's IP address), one bundle.
    private func rtcConfig(_ o: Options) -> RTCConfiguration {
        let config = RTCConfiguration()
        config.iceServers = o.ice
        config.iceTransportPolicy = .relay
        config.bundlePolicy = .maxBundle
        config.rtcpMuxPolicy = .require
        config.sdpSemantics = .unifiedPlan
        config.continualGatheringPolicy = .gatherContinually
        return config
    }

    private let pcConstraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: ["DtlsSrtpKeyAgreement": "true"])

    private func makePeerConnection(_ o: Options) {
        guard let p = factory.peerConnection(with: rtcConfig(o), constraints: pcConstraints, delegate: self) else {
            finish(reason: "failed", sendHangup: true, site: "pc-create-failed")
            return
        }
        pc = p
        if o.role == "caller" {
            let ti = RTCRtpTransceiverInit()
            ti.direction = .sendRecv
            ti.streamIds = ["local"]
            audioTx = p.addTransceiver(with: audioTrack!, init: ti)
            let vi = RTCRtpTransceiverInit()
            vi.direction = .sendRecv
            vi.streamIds = ["local"]
            if camOn, let v = videoTrack {
                videoTx = p.addTransceiver(with: v, init: vi)
            } else {
                videoTx = p.addTransceiver(of: .video, init: vi)
            }
            tuneSenders()
        }
    }

    // MARK: camera

    private func startCamera() {
        guard let cap = capturer else { return }
        let devices = RTCCameraVideoCapturer.captureDevices()
        guard let device = devices.first(where: { $0.position == facing }) ?? devices.first else { return }
        // 720p (1280x720) when the camera has it, else the closest under 1080p; 30 images per second.
        // Smaller when the phone is hot (CaptureHeat).
        let want = heat.size(lines: 720)
        let formats = RTCCameraVideoCapturer.supportedFormats(for: device)
        func dims(_ f: AVCaptureDevice.Format) -> CMVideoDimensions { CMVideoFormatDescriptionGetDimensions(f.formatDescription) }
        func far(_ f: AVCaptureDevice.Format) -> Int { abs(Int(dims(f).width) - want.width) + abs(Int(dims(f).height) - want.height) }
        let fit = formats.filter { dims($0).width <= 1920 && dims($0).height <= 1080 }
        let format = fit.min(by: { far($0) < far($1) }) ?? formats.last
        guard let fmt = format else { return }
        let maxFps = fmt.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 30
        let fps = Int(min(Double(want.fps), maxFps))
        // iOS 18: a calling app (voip background mode) keeps its camera in the background and in
        // Picture in Picture, as FaceTime does.
        if #available(iOS 16.0, *) {
            let session = cap.captureSession
            if session.isMultitaskingCameraAccessSupported {
                session.beginConfiguration()
                session.isMultitaskingCameraAccessEnabled = true
                session.commitConfiguration()
                cameraKeepsRunning = true
            }
        }
        camWatch.begin(cap.captureSession)
        cap.startCapture(with: device, format: fmt, fps: fps) { [weak self] error in
            DispatchQueue.main.async {
                guard let self = self, self.capturer === cap, self.camOn else { return }
                if error != nil { self.camWatch.lost("start-failed") }
                self.onLocalVideo?(self.videoTrack, self.facing == .front)
            }
        }
    }

    /// The camera stopped giving pictures (CameraWatch): closed for good, then opened again.
    private func restartCamera() {
        guard let cap = capturer else { return }
        cap.stopCapture { [weak self] in
            DispatchQueue.main.async {
                guard let self = self, self.active, self.camOn, self.capturer === cap else { return }
                self.startCamera()
            }
        }
    }

    /// The other phone receives no picture from me although my camera is on (lib/call-watch.ts);
    /// `n` is how many times it has asked. First what is most likely, then more.
    private func pictureAsked(_ n: Int) {
        guard active, camOn, Date().timeIntervalSince(healedAt) > 5 else { return }
        healedAt = Date()
        if !camWatch.alive { camWatch.retryNow(); return }
        // The camera works: its sender starts over, with a full picture first.
        if let s = videoTx?.sender {
            if s.track == nil { s.track = videoTrack }
            setSending(s, false)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                self?.setSending(s, true)
                self?.tuneSenders()
            }
        }
        if n == 2 { restartCamera() }
        if n >= 3 { restart() }
    }

    private func setSending(_ s: RTCRtpSender, _ on: Bool) {
        let p = s.parameters
        p.encodings.forEach { $0.isActive = on }
        s.parameters = p
    }

    /// The phone heated up or cooled down: same camera, new size.
    private func heatChanged() {
        guard active, camOn, capturer != nil else { return }
        startCamera()
    }

    private func stopCamera() {
        camWatch.end()
        capturer?.stopCapture()
        onLocalVideo?(nil, false)
    }

    func setCamera(on: Bool, front: Bool?) {
        if let front = front { facing = front ? .front : .back }
        camOn = on
        if on {
            if let v = videoTrack, let tx = videoTx, tx.sender.track == nil { tx.sender.track = v }
            for l in links.values { if let tx = l.videoTx { tx.sender.track = videoTrack } }
            startCamera()
        } else {
            stopCamera()
            videoTx?.sender.track = nil
            for l in links.values { l.videoTx?.sender.track = nil }
        }
        if isGroup { tuneGroup() }
        sendMedia()
        emitState()
    }

    func setMic(_ on: Bool, fromSystem: Bool = false) {
        micOn = on
        audioTrack?.isEnabled = on
        if !fromSystem, let id = options?.callId { CallManager.shared.setMuted(callId: id, muted: !on) }
        sendMedia()
        emitState()
    }

    /// Leaving the app: the other side sees "video paused" while the camera is not sending.
    func setAway(_ away: Bool) {
        guard active else { return }
        var d: [String: Any] = ["mic": micOn, "cam": camOn && !camWatch.down && !away]
        if away { d["away"] = true }
        send("media", d)
    }

    // MARK: signalling

    func send(_ k: String, _ d: Any? = nil, to: String? = nil) {
        guard let o = options else { return }
        var sig: [String: Any] = ["k": k, "f": o.deviceId, "u": o.userId]
        if o.group {
            if let t = to { sig["t"] = t }
            if k == "hello" || k == "desc", let me = o.me { sig["p"] = me }
        } else if let t = to ?? (["desc", "cand", "media", "react", "upgrade"].contains(k) ? o.peerDevice : nil) { sig["t"] = t }
        if let d = d { sig["d"] = d }
        signal?.send(sig)
    }

    /// Mic/camera state as the web engine sends it (`media {mic, cam, screen}`).
    private func sendMedia() {
        // A camera that stopped is said to be off: "camera off" is true, a still picture is not.
        send("media", ["mic": micOn, "cam": camOn && !camWatch.down])
    }

    /// A signal the page sends itself (reactions, the switch to a group call, "stall").
    func sendFromPage(_ k: String, _ d: [String: Any]?) {
        send(k, d)
        // Asked three times for the other person's picture in vain: look for a new path too.
        if k == "media", ((d?["stall"] as? NSNumber)?.intValue ?? 0) >= 3 { restart() }
    }

    private func received(_ sig: [String: Any]) {
        guard let o = options, let k = sig["k"] as? String, let f = sig["f"] as? String, f != o.deviceId else { return }
        if o.group {
            receivedGroup(k, f, sig, o)
            return
        }
        if let t = sig["t"] as? String, t != o.deviceId {
            // The caller took the answer of another of my phones: this one stops.
            if k == "taken", o.role == "callee", o.peerDevice == nil { finish(reason: "answeredElsewhere", sendHangup: false, site: "taken-elsewhere") }
            return
        }
        // Only the device we talk to (the one that answered, or the caller's) may speak in the call.
        if let peer = options?.peerDevice, f != peer {
            if o.role == "caller", k == "accept" { send("taken", to: f) } // a second phone answered late
            return
        }
        if options?.peerDevice == nil {
            if o.role == "callee", k == "taken" { options?.peerDevice = f; heardPeer = true; return }
            if o.role == "callee", k == "desc" { options?.peerDevice = f }
            if o.role == "caller", k == "accept" { options?.peerDevice = f; send("taken", to: f) }
        }
        heardPeer = true
        // The callee keeps saying "accept" until our offer reaches it: our "taken" got lost, say it again.
        if o.role == "caller", k == "accept", f == options?.peerDevice { send("taken", to: f) }
        switch k {
        case "desc": if let d = sig["d"] as? [String: Any] { onDescription(d) }
        case "cand": if let d = sig["d"] as? [String: Any] { onCandidate(d) }
        case "hangup", "decline", "busy", "cancel":
            finish(reason: k == "hangup" ? "ended" : k == "decline" ? "declined" : k == "busy" ? "busy" : "ended", sendHangup: false, site: "rx:\(k)")
        case "media":
            let d = sig["d"] as? [String: Any] ?? [:]
            remoteMic = (d["mic"] as? Bool) != false
            remoteCam = (d["cam"] as? Bool) == true
            remoteAway = (d["away"] as? Bool) == true
            if let n = (d["stall"] as? NSNumber)?.intValue, n > 0 { pictureAsked(n) }
            emit("signal", sig)
            emitState()
        default:
            // react, upgrade, accept/taken repeats: the page decides.
            emit("signal", sig)
        }
    }

    private func describe(_ d: RTCSessionDescription) -> [String: Any] {
        let type = RTCSessionDescription.string(for: d.type)
        return ["type": type, "sdp": NativeCallEngine.tuneOpus(d.sdp)]
    }

    private func onDescription(_ d: [String: Any]) {
        guard let p = pc, let typeName = d["type"] as? String, let sdp = d["sdp"] as? String else { return }
        let type = RTCSessionDescription.type(for: typeName)
        let polite = options?.role == "callee"
        let collision = type == .offer && (makingOffer || p.signalingState != .stable)
        ignoreOffer = !polite && collision
        if ignoreOffer { return }
        // The same offer again: the caller missed our answer. Making another one would only confuse it.
        if type == .offer, let a = answered, a.offer == sdp {
            send("desc", describe(a.answer))
            for c in sentCandidates { send("cand", c) }
            return
        }
        p.setRemoteDescription(RTCSessionDescription(type: type, sdp: sdp)) { [weak self] err in
            DispatchQueue.main.async {
                guard let self = self, err == nil, let p = self.pc else { return }
                for c in self.pendingCandidates { p.add(c) { _ in } }
                self.pendingCandidates.removeAll()
                guard type == .offer else { return }
                if polite, self.audioTx == nil { self.fillSlots() }
                p.answer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { answer, _ in
                    guard let answer = answer else { return }
                    let tuned = RTCSessionDescription(type: answer.type, sdp: NativeCallEngine.tuneOpus(answer.sdp))
                    p.setLocalDescription(tuned) { err in
                        DispatchQueue.main.async {
                            guard err == nil, p === self.pc else { return }
                            self.answered = (sdp, tuned)
                            self.send("desc", self.describe(tuned))
                            // A repeated offer means the caller may have missed our earlier messages.
                            for c in self.sentCandidates { self.send("cand", c) }
                        }
                    }
                }
            }
        }
    }

    /// Callee: our microphone and camera go into the slots the caller's offer created.
    private func fillSlots() {
        guard let p = pc else { return }
        for tx in p.transceivers {
            if tx.mediaType == .audio, audioTx == nil { audioTx = tx }
            if tx.mediaType == .video, videoTx == nil { videoTx = tx }
        }
        if let tx = audioTx {
            tx.setDirection(.sendRecv, error: nil)
            tx.sender.track = audioTrack
            tx.sender.streamIds = ["local"]
        }
        if let tx = videoTx {
            tx.setDirection(.sendRecv, error: nil)
            tx.sender.track = camOn ? videoTrack : nil
            tx.sender.streamIds = ["local"]
        }
        tuneSenders()
    }

    private func onCandidate(_ d: [String: Any]) {
        guard let sdp = d["candidate"] as? String, !sdp.isEmpty else { return }
        let c = RTCIceCandidate(sdp: sdp, sdpMLineIndex: Int32((d["sdpMLineIndex"] as? Int) ?? 0), sdpMid: d["sdpMid"] as? String)
        guard let p = pc, p.remoteDescription != nil else { pendingCandidates.append(c); return }
        p.add(c) { _ in }
    }

    private func makeOffer() {
        guard let p = pc, options?.role == "caller" else { return }
        makingOffer = true
        p.offer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { [weak self] offer, _ in
            guard let self = self, let offer = offer else { DispatchQueue.main.async { self?.makingOffer = false }; return }
            let tuned = RTCSessionDescription(type: offer.type, sdp: NativeCallEngine.tuneOpus(offer.sdp))
            p.setLocalDescription(tuned) { err in
                DispatchQueue.main.async {
                    self.makingOffer = false
                    if err == nil { self.send("desc", self.describe(tuned)) }
                }
            }
        }
    }

    private func resend() {
        guard let p = pc, options?.role == "caller" else { return }
        if p.signalingState == .haveLocalOffer, let d = p.localDescription { send("desc", describe(d)) }
        for c in sentCandidates { send("cand", c) }
    }

    /// Voice first (high priority, up to 96 kb/s), then HD video up to 2.5 Mb/s at 30 fps, "balanced".
    private func tuneSenders() {
        if let s = audioTx?.sender {
            let p = s.parameters
            if let e = p.encodings.first {
                e.maxBitrateBps = NSNumber(value: 96_000)
                e.networkPriority = .high
                e.bitratePriority = 4
            }
            s.parameters = p
        }
        if let s = videoTx?.sender {
            let p = s.parameters
            if let e = p.encodings.first {
                e.maxBitrateBps = NSNumber(value: 2_500_000)
                e.maxFramerate = NSNumber(value: 30)
                e.networkPriority = .medium
            }
            p.degradationPreference = NSNumber(value: RTCDegradationPreference.balanced.rawValue)
            s.parameters = p
        }
    }

    // MARK: connection

    private func connectionChanged(_ state: RTCPeerConnectionState) {
        switch state {
        case .connected:
            reconnectTimer?.invalidate(); reconnectTimer = nil
            restartedAt = nil
            giveUpTimer?.invalidate(); giveUpTimer = nil
            if startedAt == nil {
                startedAt = Date()
                if let id = options?.callId { CallManager.shared.reportConnected(callId: id) }
            }
            phase = .active
            tuneSenders()
            sendMedia()
            emitState()
        case .disconnected, .failed:
            // Before the first connection too, a path that failed is looked for again.
            if phase == .connecting, state == .failed { restart() }
            guard phase == .active || phase == .reconnecting else { return }
            phase = .reconnecting
            emitState()
            if state == .failed { restart() }
            // A moment for the network (lift, tunnel, Wi-Fi to 4G), then keep looking for a new path
            // until it is back or we give up: one restart is not enough, its offer or the answer can
            // be lost (broadcasts are fire and forget) or sent while the network is still gone.
            // Every 3 s: the pending offer again, or a fresh restart every 8 s (same as Android).
            if reconnectTimer == nil {
                let t = Timer(fire: Date().addingTimeInterval(4), interval: 3, repeats: true) { [weak self] t in
                    guard let self = self, self.phase == .reconnecting else { t.invalidate(); return }
                    self.rescue()
                }
                RunLoop.main.add(t, forMode: .common)
                reconnectTimer = t
            }
            if giveUpTimer == nil {
                giveUpTimer = Timer.scheduledTimer(withTimeInterval: 25, repeats: false) { [weak self] _ in
                    guard let self = self, self.phase == .reconnecting else { return }
                    self.finish(reason: "failed", sendHangup: true, site: "reconnect-timeout")
                }
            }
        default:
            break
        }
    }

    private func restart() {
        guard let p = pc, options?.role == "caller" else { return }
        restartedAt = Date()
        p.restartIce()
    }

    /// Caller, while reconnecting: repeat a restart offer that got no answer, or restart again.
    private func rescue() {
        guard let p = pc, options?.role == "caller", !makingOffer else { return }
        if p.signalingState == .haveLocalOffer { resend(); return }
        if let at = restartedAt, Date().timeIntervalSince(at) < 8 { return }
        restart()
    }

    // MARK: end

    /// The page, CallKit or the other side ended the call.
    func finish(reason: String, sendHangup: Bool, site: String = "") {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let o = options, phase != .ended, phase != .idle else { return }
        let duration = startedAt.map { Date().timeIntervalSince($0) } ?? 0
        phase = .ended
        emit("ended", ["reason": reason, "site": site, "duration": duration, "callId": o.callId])
        CallManager.shared.nativeCallEnded(callId: o.callId, remote: !sendHangup)
        // The goodbye leaves even when the channel is not open right now (RealtimeSignal.leave).
        if sendHangup { signal?.leave(["k": o.group ? "bye" : "hangup", "f": o.deviceId, "u": o.userId]) } else { signal?.close() }
        signal = nil
        teardown()
    }

    /// The call is becoming a group call (lib/group-call.ts): stop this link without a hangup.
    func detach() {
        guard options != nil else { return }
        phase = .ended
        signal?.close()
        signal = nil
        teardown()
    }

    private func teardown() {
        timers.forEach { $0.invalidate() }
        timers.removeAll()
        reconnectTimer?.invalidate(); reconnectTimer = nil
        giveUpTimer?.invalidate(); giveUpTimer = nil
        restartedAt = nil
        heat.stop()
        camWatch.end()
        camWatch.next = nil
        answered = nil
        healedAt = .distantPast
        capturer?.stopCapture()
        pc?.close()
        pc = nil
        for l in links.values {
            l.pc.close()
            onGroupVideo?(l.device, nil)
        }
        links.removeAll()
        emptySince = nil
        onRemoteVideo?(nil)
        onLocalVideo?(nil, false)
        remoteVideo = nil
        audioTrack = nil
        videoTrack = nil
        videoSource = nil
        capturer = nil
        effects = nil
        VideoEffects.shared.clear()
        audioTx = nil
        videoTx = nil
        RTCAudioSession.sharedInstance().isAudioEnabled = false
        closeOwnAudio()
        options = nil
        startedAt = nil
        phase = .idle
        UIApplication.shared.isIdleTimerDisabled = false
    }

    private func reset() {
        teardown()
        pendingCandidates.removeAll()
        sentCandidates.removeAll()
        makingOffer = false
        ignoreOffer = false
    }

    // MARK: CallKit audio

    func audioActivated(_ session: AVAudioSession) {
        ownsAudio = false
        RTCAudioSession.sharedInstance().audioSessionDidActivate(session)
        RTCAudioSession.sharedInstance().isAudioEnabled = true
        configureAudio()
    }

    func audioDeactivated(_ session: AVAudioSession) {
        RTCAudioSession.sharedInstance().audioSessionDidDeactivate(session)
        RTCAudioSession.sharedInstance().isAudioEnabled = false
    }

    /// CallKit refused the call (the system is busy): nobody will open the audio session for us, and a
    /// call that connects without it is silent on both sides. The engine opens it itself.
    func activateOwnAudio() {
        guard active, !CallManager.shared.audioActive, !ownsAudio else { return }
        let session = AVAudioSession.sharedInstance()
        configureAudio()
        do { try session.setActive(true) } catch { return }
        ownsAudio = true
        let rtc = RTCAudioSession.sharedInstance()
        rtc.audioSessionDidActivate(session)
        rtc.isAudioEnabled = true
        configureAudio()
    }

    private func closeOwnAudio() {
        guard ownsAudio else { return }
        ownsAudio = false
        let session = AVAudioSession.sharedInstance()
        RTCAudioSession.sharedInstance().audioSessionDidDeactivate(session)
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }

    static let headsets: Set<AVAudioSession.Port> = [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .headphones, .carAudio, .airPlay, .usbAudio]

    /// AirPods, a headset or a car carries the sound right now.
    static var onHeadset: Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains { headsets.contains($0.portType) }
    }

    /// Video calls on the loudspeaker, voice calls on the earpiece (like a phone call), unless a
    /// headset or a car is connected: then the sound stays there until the member picks the loudspeaker.
    /// WebRTC applies its own settings when it starts the sound, so it is given the same ones.
    func configureAudio() {
        let loud = speakerChoice ?? (options?.video == true)
        let conf = RTCAudioSessionConfiguration.webRTC()
        conf.category = AVAudioSession.Category.playAndRecord.rawValue
        conf.categoryOptions = [.allowBluetooth, .allowBluetoothA2DP]
        conf.mode = (loud ? AVAudioSession.Mode.videoChat : AVAudioSession.Mode.voiceChat).rawValue
        RTCAudioSessionConfiguration.setWebRTC(conf)
        let rtc = RTCAudioSession.sharedInstance()
        rtc.lockForConfiguration()
        defer { rtc.unlockForConfiguration() }
        try? rtc.setConfiguration(conf)
        let speaker = loud && (speakerChoice == true || !NativeCallEngine.onHeadset)
        try? rtc.overrideOutputAudioPort(speaker ? .speaker : .none)
    }

    /// The member's own choice on the call screen: kept for the rest of the call.
    func setSpeaker(_ on: Bool) {
        speakerChoice = on
        configureAudio()
    }

    /// The headset went away mid-call: back to this call's usual output (iOS alone would leave a video
    /// call in the earpiece). A headset that arrives takes the sound over by itself.
    private func routeChanged(_ n: Notification) {
        guard active, let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
        if reason == .newDeviceAvailable { speakerChoice = nil }
        guard reason == .oldDeviceUnavailable else { return }
        speakerChoice = nil
        configureAudio()
    }

    // MARK: page

    /// Everything the page needs to show (or show again, after a reload) the call screen.
    func snapshot() -> [String: Any] {
        guard let o = options else { return ["phase": "idle", "version": NativeCallEngine.version] }
        var s: [String: Any] = [
            "version": NativeCallEngine.version,
            "phase": phase.rawValue,
            "callId": o.callId,
            "role": o.role,
            "video": o.video,
            "micOn": micOn,
            "camOn": camOn,
            "facing": facing == .front ? "user" : "environment",
            "remoteMic": remoteMic,
            "remoteCam": remoteCam,
            "remoteAway": remoteAway,
            "peerName": o.peerName,
            "deviceId": o.deviceId,
        ]
        if let d = o.peerDevice { s["peerDevice"] = d }
        if let a = o.peerAvatar { s["peerAvatar"] = a }
        if let c = o.conversationId { s["conversationId"] = c }
        if let t = startedAt { s["startedAt"] = t.timeIntervalSince1970 * 1000 }
        if o.group {
            s["group"] = true
            s["members"] = links.values.sorted { $0.createdAt < $1.createdAt }.map { l -> [String: Any] in
                ["device": l.device, "peer": l.peer, "mic": l.mic, "cam": l.cam, "state": NativeCallEngine.name(l.state), "level": l.level, "video": l.video != nil]
            }
        }
        return s
    }

    static func name(_ s: RTCPeerConnectionState) -> String {
        switch s {
        case .new: return "new"
        case .connecting: return "connecting"
        case .connected: return "connected"
        case .disconnected: return "disconnected"
        case .failed: return "failed"
        case .closed: return "closed"
        @unknown default: return "new"
        }
    }

    func stats(_ done: @escaping ([String: Any]) -> Void) {
        if isGroup {
            // The worst link decides the bars: that is the person most likely to freeze.
            let all = links.values.map { $0.pc }
            guard !all.isEmpty else { done([:]); return }
            var results: [[String: Any]] = []
            let group = DispatchGroup()
            for p in all {
                group.enter()
                NativeCallEngine.read(p) { r in results.append(r); group.leave() }
            }
            group.notify(queue: .main) {
                done(results.max(by: { (($0["rtt"] as? Int) ?? 0) < (($1["rtt"] as? Int) ?? 0) }) ?? [:])
            }
            return
        }
        guard let p = pc else { done([:]); return }
        let down = camWatch.down, restarts = camWatch.restarts
        NativeCallEngine.read(p) { r in
            var r = r
            if down { r["camDown"] = 1 }
            if restarts > 0 { r["camRestarts"] = restarts }
            done(r)
        }
    }

    /// Calls `done` on the main queue.
    private static func read(_ p: RTCPeerConnection, _ done: @escaping ([String: Any]) -> Void) {
        p.statistics { report in
            var out: [String: Any] = ["lost": 0, "received": 0, "inBytes": 0, "at": Date().timeIntervalSince1970 * 1000]
            var lost = 0, received = 0, inBytes = 0
            for (_, s) in report.statistics {
                let v = s.values
                if s.type == "candidate-pair", (v["state"] as? String) == "succeeded", (v["nominated"] as? NSNumber)?.boolValue == true {
                    if let rtt = v["currentRoundTripTime"] as? NSNumber { out["rtt"] = Int(rtt.doubleValue * 1000) }
                    if let b = v["availableOutgoingBitrate"] as? NSNumber { out["outKbps"] = Int(b.doubleValue / 1000) }
                } else if s.type == "inbound-rtp" {
                    lost += (v["packetsLost"] as? NSNumber)?.intValue ?? 0
                    received += (v["packetsReceived"] as? NSNumber)?.intValue ?? 0
                    inBytes += (v["bytesReceived"] as? NSNumber)?.intValue ?? 0
                    if (v["kind"] as? String) == "video" {
                        if let w = v["frameWidth"] as? NSNumber { out["width"] = w.intValue }
                        if let h = v["frameHeight"] as? NSNumber { out["height"] = h.intValue }
                        if let f = v["framesPerSecond"] as? NSNumber { out["fps"] = Int(f.doubleValue.rounded()) }
                        if let f = v["framesDecoded"] as? NSNumber { out["frames"] = f.intValue }
                        if let f = v["freezeCount"] as? NSNumber { out["freezes"] = f.intValue }
                    }
                } else if s.type == "outbound-rtp", (v["kind"] as? String) == "video" {
                    if let f = v["framesPerSecond"] as? NSNumber { out["outFps"] = Int(f.doubleValue.rounded()) }
                    if let w = v["frameWidth"] as? NSNumber { out["outWidth"] = w.intValue }
                }
            }
            out["lost"] = lost
            out["received"] = received
            out["inBytes"] = inBytes
            DispatchQueue.main.async { done(out) }
        }
    }

    private func emitState() {
        emit("state", snapshot())
    }

    private func emit(_ name: String, _ data: [String: Any]) {
        onEvent?(name, data)
    }

    private func repeatEvery(_ s: TimeInterval, _ body: @escaping (Timer) -> Void) {
        let t = Timer.scheduledTimer(withTimeInterval: s, repeats: true, block: body)
        timers.append(t)
    }

    // MARK: SDP

    /// Same as lib/call-sdp.ts tuneOpus: Opus full band, up to 96 kb/s, in-band FEC, mono.
    static func tuneOpus(_ sdp: String) -> String {
        let lines = sdp.components(separatedBy: "\r\n")
        guard let pt = lines.compactMap({ line -> String? in
            guard line.lowercased().hasPrefix("a=rtpmap:"), line.lowercased().contains(" opus/48000") else { return nil }
            return String(line.dropFirst("a=rtpmap:".count).split(separator: " ").first ?? "")
        }).first, !pt.isEmpty else { return sdp }
        let want: [(String, String)] = [("minptime", "10"), ("useinbandfec", "1"), ("stereo", "0"), ("maxplaybackrate", "48000"), ("maxaveragebitrate", "96000")]
        var out: [String] = []
        var found = false
        for line in lines {
            if line.hasPrefix("a=fmtp:\(pt) ") {
                found = true
                var params: [(String, String)] = []
                for part in line.dropFirst("a=fmtp:\(pt) ".count).split(separator: ";") {
                    let kv = part.trimmingCharacters(in: .whitespaces).split(separator: "=", maxSplits: 1).map(String.init)
                    if kv.count == 2 { params.append((kv[0], kv[1])) }
                }
                for (k, v) in want {
                    if let i = params.firstIndex(where: { $0.0 == k }) { params[i].1 = v } else { params.append((k, v)) }
                }
                out.append("a=fmtp:\(pt) " + params.map { "\($0.0)=\($0.1)" }.joined(separator: ";"))
            } else {
                out.append(line)
            }
        }
        if !found, let i = out.firstIndex(where: { $0.hasPrefix("a=rtpmap:\(pt) ") }) {
            out.insert("a=fmtp:\(pt) " + want.map { "\($0.0)=\($0.1)" }.joined(separator: ";"), at: i + 1)
        }
        return out.joined(separator: "\r\n")
    }
}

/// The size the camera of a native call or live captures at, stepped down while the iPhone is hot, as
/// FaceTime and WhatsApp do: "serious" heat caps it at 540p, "critical" at 360p 20 fps, and the full
/// size comes back once the phone has cooled. Android twin: CaptureSize.java. Main thread only.
final class CaptureHeat {
    struct Size: Equatable {
        let width: Int
        let height: Int
        let fps: Int
    }

    private let changed: () -> Void
    private var observer: NSObjectProtocol?
    private var lines = 720
    private var now: Size?

    /// `changed`: the size to capture at is not the same any more.
    init(changed: @escaping () -> Void) { self.changed = changed }

    static func size(lines: Int, heat: ProcessInfo.ThermalState) -> Size {
        switch heat {
        case .critical: return Size(width: 640, height: 360, fps: 20)
        case .serious: return Size(width: 960, height: 540, fps: 30)
        default: return lines >= 1080 ? Size(width: 1920, height: 1080, fps: 30) : Size(width: 1280, height: 720, fps: 30)
        }
    }

    /// The size for a wish of `lines` (720 or 1080) now; follows the heat until stop().
    func size(lines: Int) -> Size {
        self.lines = lines
        let s = CaptureHeat.size(lines: lines, heat: ProcessInfo.processInfo.thermalState)
        now = s
        if observer == nil {
            observer = NotificationCenter.default.addObserver(forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
                guard let self = self else { return }
                if CaptureHeat.size(lines: self.lines, heat: ProcessInfo.processInfo.thermalState) != self.now { self.changed() }
            }
        }
        return s
    }

    func stop() {
        if let o = observer { NotificationCenter.default.removeObserver(o) }
        observer = nil
        now = nil
    }
}

/// Brings the camera of a native call or live back by itself. WebRTC's capturer only logs when iOS
/// interrupts the camera (another app, the web page that has not let go of it yet, heat, a phone call)
/// and tries once after an error: the other side then kept the last picture, or none, until the end of
/// the call. This watch sees the pictures pass: none for 2.5 s means the camera is down, whatever the
/// reason; it is opened again after 1, 2, 4, 8, then every 10 s, and at once when iOS gives it back or
/// the app returns to the screen. Android twin: CameraWatch.java. Main thread only, `capturer` aside.
final class CameraWatch: NSObject, RTCVideoCapturerDelegate {
    static let silence: TimeInterval = 2.5
    /// A camera that is opening gets a little longer before its first picture.
    static let firstPicture: TimeInterval = 4

    /// Where the pictures go: the effects, then the call.
    var next: RTCVideoCapturerDelegate? {
        get { lock.lock(); defer { lock.unlock() }; return target }
        set { lock.lock(); target = newValue; lock.unlock() }
    }

    private let wanted: () -> Bool
    private let allowed: () -> Bool
    private let restart: () -> Void
    private let changed: () -> Void

    private let lock = NSLock()
    private var target: RTCVideoCapturerDelegate?
    private var seenAt: TimeInterval = 0

    private var timer: Timer?
    private var observers: [NSObjectProtocol] = []
    private var session: AVCaptureSession?
    /// When the camera is given up as silent: pictures after `openedAt` show that it works.
    private var openedAt: TimeInterval = 0
    private var tries = 0
    private var retryAt: TimeInterval = 0
    private(set) var down = false
    /// For the call's record (lib/call-trace.ts).
    private(set) var restarts = 0

    /// - wanted: the owner still sends this camera
    /// - allowed: iOS lets the camera run now (not in the background, unless it may there)
    /// - changed: the camera went down, or came back
    init(wanted: @escaping () -> Bool, allowed: @escaping () -> Bool, restart: @escaping () -> Void, changed: @escaping () -> Void) {
        self.wanted = wanted
        self.allowed = allowed
        self.restart = restart
        self.changed = changed
    }

    private static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }
    private var lastSeen: TimeInterval { lock.lock(); defer { lock.unlock() }; return seenAt }

    /// A picture passed in the last moments.
    var alive: Bool { !down && CameraWatch.now - lastSeen < CameraWatch.silence }

    func capturer(_ capturer: RTCVideoCapturer, didCapture frame: RTCVideoFrame) {
        lock.lock()
        seenAt = CameraWatch.now
        let to = target
        lock.unlock()
        to?.capturer(capturer, didCapture: frame)
    }

    /// The camera is being opened (also for another camera, or another size).
    func begin(_ s: AVCaptureSession) {
        openedAt = CameraWatch.now
        if timer == nil {
            tries = 0
            restarts = 0
            let t = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.look() }
            RunLoop.main.add(t, forMode: .common)
            timer = t
        }
        guard session !== s else { return }
        forget()
        session = s
        let nc = NotificationCenter.default
        func on(_ name: Notification.Name, _ object: Any?, _ body: @escaping () -> Void) {
            observers.append(nc.addObserver(forName: name, object: object, queue: .main) { _ in body() })
        }
        on(Notification.Name("AVCaptureSessionRuntimeErrorNotification"), s) { [weak self] in self?.lost("runtime-error") }
        on(Notification.Name("AVCaptureSessionInterruptionEndedNotification"), s) { [weak self] in self?.sooner() }
        on(UIApplication.didBecomeActiveNotification, nil) { [weak self] in self?.sooner() }
    }

    /// The camera is off on purpose, or the call is over.
    func end() {
        timer?.invalidate()
        timer = nil
        forget()
        session = nil
        down = false
        tries = 0
    }

    private func forget() {
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers.removeAll()
    }

    private func look() {
        guard wanted() else { end(); return }
        let now = CameraWatch.now
        // In the background without the right to film: nothing to expect, and nothing to repair.
        guard allowed() else { openedAt = now; return }
        let seen = lastSeen
        if seen > openedAt, now - seen < CameraWatch.silence {
            tries = 0
            if down { down = false; changed() }
            return
        }
        if !down {
            if now - max(seen, openedAt) < (seen > openedAt ? CameraWatch.silence : CameraWatch.firstPicture) { return }
            lost("silent")
            return
        }
        if now >= retryAt { attempt() }
    }

    /// The camera gives nothing any more.
    func lost(_ why: String) {
        guard wanted(), !down else { return }
        NSLog("[native-call] camera lost: %@", why)
        down = true
        retryAt = CameraWatch.now + (tries == 0 ? 0 : wait())
        changed()
    }

    private func wait() -> TimeInterval { min(10, pow(2, Double(max(0, tries - 1)))) }

    private func attempt() {
        tries += 1
        restarts += 1
        retryAt = CameraWatch.now + max(2, wait())
        restart()
    }

    /// iOS gives the camera back: now, not at the next step.
    private func sooner() {
        guard down else { return }
        tries = 0
        // WebRTC's own capturer and iOS may start it by themselves: a moment for them first.
        retryAt = min(retryAt, CameraWatch.now + 0.7)
    }

    /// The other side says it gets no picture.
    func retryNow() {
        guard wanted(), allowed() else { return }
        if !down { lost("asked") }
        if CameraWatch.now - openedAt > 2 { attempt() }
    }
}

// MARK: group calls

extension NativeCallEngine {
    private var groupMedia: [String: Any] { ["mic": micOn, "cam": camOn && !cameraDown] }

    fileprivate func sendHello(to: String?) {
        send("hello", groupMedia, to: to)
    }

    /// Broadcasts can be lost on a weak network: hello again a few times, repeat pending offers and
    /// candidates, drop members gone silent, and read who is talking.
    fileprivate func startGroupTimers(_ o: Options) {
        var n = 0
        repeatEvery(3) { [weak self] t in
            guard let self = self, self.options?.callId == o.callId else { t.invalidate(); return }
            if n < 6 { self.sendHello(to: nil) }
            n += 1
            for l in self.links.values where l.state != .connected {
                if !l.polite, l.pc.signalingState == .haveLocalOffer, let d = l.pc.localDescription { self.send("desc", self.describe(d), to: l.device) }
                for c in l.sent { self.send("cand", c, to: l.device) }
            }
            self.dropDead()
        }
        repeatEvery(0.6) { [weak self] _ in self?.readLevels() }
    }

    fileprivate func receivedGroup(_ k: String, _ f: String, _ sig: [String: Any], _ o: Options) {
        if let t = sig["t"] as? String, t != o.deviceId { return }
        // My own other phone: the page handles "answered elsewhere" while ringing.
        if (sig["u"] as? String) == o.userId { return }
        let peer = sig["p"] as? [String: Any]
        switch k {
        case "hello":
            let fresh = links[f] == nil
            if let l = link(f, peer: peer), let d = sig["d"] as? [String: Any] {
                l.mic = (d["mic"] as? Bool) != false
                l.cam = (d["cam"] as? Bool) == true
            }
            // Answer a broadcast hello so the newcomer learns about this phone too.
            if fresh, sig["t"] == nil { sendHello(to: f) }
            emitState()
        case "bye":
            drop(f)
        case "desc":
            if let d = sig["d"] as? [String: Any] { groupDescription(f, d, peer: peer) }
        case "cand":
            guard let l = links[f], let d = sig["d"] as? [String: Any], let sdp = d["candidate"] as? String, !sdp.isEmpty else { return }
            let c = RTCIceCandidate(sdp: sdp, sdpMLineIndex: Int32((d["sdpMLineIndex"] as? Int) ?? 0), sdpMid: d["sdpMid"] as? String)
            if l.pc.remoteDescription == nil { l.pending.append(c) } else { l.pc.add(c) { _ in } }
        case "media":
            guard let l = links[f], let d = sig["d"] as? [String: Any] else { return }
            l.mic = (d["mic"] as? Bool) != false
            l.cam = (d["cam"] as? Bool) == true
            emitState()
        case "react":
            guard let l = links[f] else { return }
            var s = sig
            s["p"] = l.peer
            emit("signal", s)
        default:
            break
        }
    }

    fileprivate func link(_ device: String, peer: [String: Any]?) -> GroupLink? {
        if let have = links[device] {
            if let p = peer { have.peer = p }
            return have
        }
        guard let peer = peer, let o = options, links.count < NativeCallEngine.groupMax - 1,
              let pc = factory.peerConnection(with: rtcConfig(o), constraints: pcConstraints, delegate: self) else { return nil }
        let l = GroupLink(device: device, peer: peer, pc: pc, polite: o.deviceId > device)
        links[device] = l
        emptySince = nil
        if !l.polite, let a = audioTrack {
            let ti = RTCRtpTransceiverInit()
            ti.direction = .sendRecv
            ti.streamIds = ["local"]
            l.audioTx = pc.addTransceiver(with: a, init: ti)
            let vi = RTCRtpTransceiverInit()
            vi.direction = .sendRecv
            vi.streamIds = ["local"]
            if camOn, let v = videoTrack { l.videoTx = pc.addTransceiver(with: v, init: vi) } else { l.videoTx = pc.addTransceiver(of: .video, init: vi) }
        }
        return l
    }

    fileprivate func groupLink(for pc: RTCPeerConnection) -> GroupLink? {
        links.values.first { $0.pc === pc }
    }

    fileprivate func groupOffer(_ l: GroupLink) {
        guard !l.polite, links[l.device] === l else { return }
        l.makingOffer = true
        l.pc.offer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { [weak self] offer, _ in
            guard let self = self, let offer = offer else { DispatchQueue.main.async { l.makingOffer = false }; return }
            let tuned = RTCSessionDescription(type: offer.type, sdp: NativeCallEngine.tuneOpus(offer.sdp))
            l.pc.setLocalDescription(tuned) { err in
                DispatchQueue.main.async {
                    l.makingOffer = false
                    if err == nil { self.send("desc", self.describe(tuned), to: l.device) }
                }
            }
        }
    }

    private func groupDescription(_ f: String, _ d: [String: Any], peer: [String: Any]?) {
        guard let l = link(f, peer: peer), let typeName = d["type"] as? String, let sdp = d["sdp"] as? String else { return }
        let type = RTCSessionDescription.type(for: typeName)
        let collision = type == .offer && (l.makingOffer || l.pc.signalingState != .stable)
        if !l.polite && collision { return }
        l.pc.setRemoteDescription(RTCSessionDescription(type: type, sdp: sdp)) { [weak self] err in
            DispatchQueue.main.async {
                guard let self = self, err == nil, self.links[f] === l else { return }
                for c in l.pending { l.pc.add(c) { _ in } }
                l.pending.removeAll()
                guard type == .offer else { return }
                if l.audioTx == nil { self.fillGroup(l) }
                l.pc.answer(for: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)) { answer, _ in
                    guard let answer = answer else { return }
                    let tuned = RTCSessionDescription(type: answer.type, sdp: NativeCallEngine.tuneOpus(answer.sdp))
                    l.pc.setLocalDescription(tuned) { _ in
                        DispatchQueue.main.async {
                            self.send("desc", self.describe(tuned), to: f)
                            for c in l.sent { self.send("cand", c, to: f) }
                        }
                    }
                }
            }
        }
    }

    /// Polite side: my microphone and camera go into the slots the other phone's offer created.
    private func fillGroup(_ l: GroupLink) {
        for tx in l.pc.transceivers {
            if tx.mediaType == .audio, l.audioTx == nil { l.audioTx = tx }
            if tx.mediaType == .video, l.videoTx == nil { l.videoTx = tx }
        }
        if let tx = l.audioTx {
            tx.setDirection(.sendRecv, error: nil)
            tx.sender.track = audioTrack
            tx.sender.streamIds = ["local"]
        }
        if let tx = l.videoTx {
            tx.setDirection(.sendRecv, error: nil)
            tx.sender.track = camOn ? videoTrack : nil
            tx.sender.streamIds = ["local"]
        }
        tuneGroup()
    }

    fileprivate func groupCandidate(_ l: GroupLink, _ c: [String: Any]) {
        l.sent.append(c)
        send("cand", c, to: l.device)
    }

    fileprivate func groupStateChanged(_ l: GroupLink, _ state: RTCPeerConnectionState) {
        l.state = state
        switch state {
        case .connected:
            l.failedAt = nil
            if phase != .active {
                phase = .active
                if startedAt == nil {
                    startedAt = Date()
                    if let id = options?.callId { CallManager.shared.reportConnected(callId: id) }
                }
            }
            tuneGroup()
        case .disconnected, .failed:
            if l.failedAt == nil { l.failedAt = Date() }
            if !l.polite { l.pc.restartIce() }
        default:
            break
        }
        emitState()
    }

    fileprivate func groupVideo(_ l: GroupLink, _ track: RTCVideoTrack) {
        l.video = track
        onGroupVideo?(l.device, track)
        emitState()
    }

    /// Shares the upload between links: 2.5 Mb/s for one other person, less (and smaller) for more,
    /// so this phone's upload stays about the same as in a one-to-one call.
    fileprivate func tuneGroup() {
        let n = max(1, links.count)
        let video = max(300_000, min(2_500_000, 2_600_000 / n))
        let scale: Double = n >= 4 ? 2 : n >= 2 ? 1.5 : 1
        for l in links.values {
            if let s = l.audioTx?.sender {
                let p = s.parameters
                if let e = p.encodings.first {
                    e.maxBitrateBps = NSNumber(value: 64_000)
                    e.networkPriority = .high
                }
                s.parameters = p
            }
            if let s = l.videoTx?.sender {
                let p = s.parameters
                if let e = p.encodings.first {
                    e.maxBitrateBps = NSNumber(value: video)
                    e.maxFramerate = NSNumber(value: n >= 4 ? 20 : 30)
                    e.scaleResolutionDownBy = NSNumber(value: scale)
                    e.networkPriority = .medium
                }
                p.degradationPreference = NSNumber(value: RTCDegradationPreference.balanced.rawValue)
                s.parameters = p
            }
        }
    }

    private func readLevels() {
        for l in links.values {
            l.pc.statistics { [weak self] report in
                var level = 0.0
                for (_, st) in report.statistics where st.type == "inbound-rtp" {
                    if (st.values["kind"] as? String) == "audio", let a = st.values["audioLevel"] as? NSNumber { level = a.doubleValue }
                }
                DispatchQueue.main.async {
                    guard let self = self, self.links[l.device] === l else { return }
                    let changed = (level > 0.04) != (l.level > 0.04)
                    l.level = level
                    if changed { self.emitState() }
                }
            }
        }
    }

    private func dropDead() {
        let now = Date()
        for l in Array(links.values) {
            if let f = l.failedAt, now.timeIntervalSince(f) > 20 { drop(l.device) }
            // Never connected within 40 s: they left (or lost the network) without a goodbye.
            else if l.state != .connected, l.failedAt == nil, now.timeIntervalSince(l.createdAt) > 40 { drop(l.device) }
        }
        // Nobody left for a while (and the page did not end it, e.g. it is reloading): end the call.
        if links.isEmpty {
            if emptySince == nil { emptySince = now }
            if let e = emptySince, now.timeIntervalSince(e) > 50 { finish(reason: "ended", sendHangup: true, site: "group-empty") }
        }
    }

    fileprivate func drop(_ device: String) {
        guard let l = links.removeValue(forKey: device) else { return }
        l.pc.close()
        onGroupVideo?(device, nil)
        tuneGroup()
        emitState()
    }
}

// MARK: RTCPeerConnectionDelegate

extension NativeCallEngine: RTCPeerConnectionDelegate {
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}

    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if peerConnection === self.pc { self.makeOffer() } else if let l = self.groupLink(for: peerConnection) { self.groupOffer(l) }
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        let c: [String: Any] = ["candidate": candidate.sdp, "sdpMLineIndex": Int(candidate.sdpMLineIndex), "sdpMid": candidate.sdpMid ?? "0"]
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if peerConnection === self.pc {
                self.sentCandidates.append(c)
                self.send("cand", c)
            } else if let l = self.groupLink(for: peerConnection) {
                self.groupCandidate(l, c)
            }
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if peerConnection === self.pc { self.connectionChanged(newState) } else if let l = self.groupLink(for: peerConnection) { self.groupStateChanged(l, newState) }
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didStartReceivingOn transceiver: RTCRtpTransceiver) {
        guard transceiver.mediaType == .video, let track = transceiver.receiver.track as? RTCVideoTrack else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if peerConnection === self.pc {
                self.remoteVideo = track
                self.onRemoteVideo?(track)
            } else if let l = self.groupLink(for: peerConnection) {
                self.groupVideo(l, track)
            }
        }
    }
}
