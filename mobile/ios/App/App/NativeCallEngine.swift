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
    }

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

    private lazy var factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        return RTCPeerConnectionFactory(encoderFactory: RTCDefaultVideoEncoderFactory(), decoderFactory: RTCDefaultVideoDecoderFactory())
    }()

    private var pc: RTCPeerConnection?
    private var signal: RealtimeSignal?
    private var audioTrack: RTCAudioTrack?
    private var videoSource: RTCVideoSource?
    private var videoTrack: RTCVideoTrack?
    private var capturer: RTCCameraVideoCapturer?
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
        if active {
            if options?.callId == o.callId { return nil } // the page asked twice (reload): keep going
            return "busy"
        }
        guard let uuid = UUID(uuidString: o.callId) else { return "bad-call-id" }
        reset()
        options = o
        phase = .connecting
        micOn = true
        camOn = o.video
        facing = .front
        remoteMic = true
        remoteCam = o.video
        remoteAway = false
        heardPeer = o.role == "caller" && o.peerDevice != nil

        // CallKit owns every call (outgoing and answered-in-the-app too): the system knows we are
        // on a call (audio priority, Bluetooth, lock screen, a GSM call arriving), and ending it
        // anywhere (Dynamic Island, headset, the page) goes through one path.
        CallManager.shared.adoptNativeCall(uuid: uuid, callId: o.callId, name: o.peerName, video: o.video)
        // Answered on the CallKit screen: the audio session was handed over before we started.
        if CallManager.shared.audioActive {
            RTCAudioSession.sharedInstance().isAudioEnabled = true
            configureAudio()
        }
        UIApplication.shared.isIdleTimerDisabled = o.video

        guard let s = RealtimeSignal(realtimeURL: o.realtimeURL, anonKey: o.anonKey, channel: "call-\(o.callId)") else { return "bad-realtime-url" }
        signal = s
        s.onMessage = { [weak self] sig in self?.received(sig) }
        s.onState = { [weak self] st in self?.emit("signal-state", ["state": st]) }
        s.onJoined = { [weak self] in self?.onJoined() }
        s.connect()

        makeTracks(video: o.video)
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
        return nil
    }

    private func onJoined() {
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
        capturer = RTCCameraVideoCapturer(delegate: src)
        if video { startCamera() }
    }

    private func makePeerConnection(_ o: Options) {
        let config = RTCConfiguration()
        config.iceServers = o.ice
        config.iceTransportPolicy = .relay
        config.bundlePolicy = .maxBundle
        config.rtcpMuxPolicy = .require
        config.sdpSemantics = .unifiedPlan
        config.continualGatheringPolicy = .gatherContinually
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: ["DtlsSrtpKeyAgreement": "true"])
        guard let p = factory.peerConnection(with: config, constraints: constraints, delegate: self) else {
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
        let formats = RTCCameraVideoCapturer.supportedFormats(for: device)
        func dims(_ f: AVCaptureDevice.Format) -> CMVideoDimensions { CMVideoFormatDescriptionGetDimensions(f.formatDescription) }
        let fit = formats.filter { dims($0).width <= 1920 && dims($0).height <= 1080 }
        let format = fit.min(by: { abs(Int(dims($0).width) - 1280) + abs(Int(dims($0).height) - 720) < abs(Int(dims($1).width) - 1280) + abs(Int(dims($1).height) - 720) }) ?? formats.last
        guard let fmt = format else { return }
        let maxFps = fmt.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 30
        let fps = Int(min(30, maxFps))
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
        cap.startCapture(with: device, format: fmt, fps: fps) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.onLocalVideo?(self.videoTrack, self.facing == .front)
            }
        }
    }

    private func stopCamera() {
        capturer?.stopCapture()
        onLocalVideo?(nil, false)
    }

    func setCamera(on: Bool, front: Bool?) {
        if let front = front { facing = front ? .front : .back }
        camOn = on
        if on {
            if let v = videoTrack, let tx = videoTx, tx.sender.track == nil { tx.sender.track = v }
            startCamera()
        } else {
            stopCamera()
            videoTx?.sender.track = nil
        }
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
        var d: [String: Any] = ["mic": micOn, "cam": camOn && !away]
        if away { d["away"] = true }
        send("media", d)
    }

    // MARK: signalling

    func send(_ k: String, _ d: Any? = nil, to: String? = nil) {
        guard let o = options else { return }
        var sig: [String: Any] = ["k": k, "f": o.deviceId, "u": o.userId]
        if let t = to ?? (["desc", "cand", "media", "react", "upgrade"].contains(k) ? o.peerDevice : nil) { sig["t"] = t }
        if let d = d { sig["d"] = d }
        signal?.send(sig)
    }

    /// Mic/camera state as the web engine sends it (`media {mic, cam, screen}`).
    private func sendMedia() {
        send("media", ["mic": micOn, "cam": camOn])
    }

    private func received(_ sig: [String: Any]) {
        guard let o = options, let k = sig["k"] as? String, let f = sig["f"] as? String, f != o.deviceId else { return }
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
                    p.setLocalDescription(tuned) { _ in
                        DispatchQueue.main.async {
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
            guard phase == .active || phase == .reconnecting else { return }
            phase = .reconnecting
            emitState()
            if state == .failed { restart() }
            // A moment for the network (lift, tunnel, Wi-Fi to 4G), then a new path, then give up.
            if reconnectTimer == nil {
                reconnectTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: false) { [weak self] _ in self?.restart() }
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
        p.restartIce()
    }

    // MARK: end

    /// The page, CallKit or the other side ended the call.
    func finish(reason: String, sendHangup: Bool, site: String = "") {
        dispatchPrecondition(condition: .onQueue(.main))
        guard let o = options, phase != .ended, phase != .idle else { return }
        if sendHangup { send("hangup") }
        let duration = startedAt.map { Date().timeIntervalSince($0) } ?? 0
        phase = .ended
        emit("ended", ["reason": reason, "site": site, "duration": duration, "callId": o.callId])
        CallManager.shared.nativeCallEnded(callId: o.callId, remote: !sendHangup)
        let s = signal
        DispatchQueue.main.asyncAfter(deadline: .now() + (sendHangup ? 0.5 : 0)) { s?.close() }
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
        capturer?.stopCapture()
        pc?.close()
        pc = nil
        onRemoteVideo?(nil)
        onLocalVideo?(nil, false)
        remoteVideo = nil
        audioTrack = nil
        videoTrack = nil
        videoSource = nil
        capturer = nil
        audioTx = nil
        videoTx = nil
        RTCAudioSession.sharedInstance().isAudioEnabled = false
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
        RTCAudioSession.sharedInstance().audioSessionDidActivate(session)
        RTCAudioSession.sharedInstance().isAudioEnabled = true
        configureAudio()
    }

    func audioDeactivated(_ session: AVAudioSession) {
        RTCAudioSession.sharedInstance().audioSessionDidDeactivate(session)
        RTCAudioSession.sharedInstance().isAudioEnabled = false
    }

    /// Video calls on the loudspeaker, voice calls on the earpiece (like a phone call).
    func configureAudio() {
        let rtc = RTCAudioSession.sharedInstance()
        rtc.lockForConfiguration()
        defer { rtc.unlockForConfiguration() }
        let video = options?.video == true
        try? rtc.setCategory(.playAndRecord, with: [.allowBluetooth, .allowBluetoothA2DP])
        try? rtc.setMode(video ? .videoChat : .voiceChat)
        try? rtc.overrideOutputAudioPort(video ? .speaker : .none)
    }

    func setSpeaker(_ on: Bool) {
        let rtc = RTCAudioSession.sharedInstance()
        rtc.lockForConfiguration()
        try? rtc.overrideOutputAudioPort(on ? .speaker : .none)
        rtc.unlockForConfiguration()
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
        return s
    }

    func stats(_ done: @escaping ([String: Any]) -> Void) {
        guard let p = pc else { done([:]); return }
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
                    }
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

// MARK: RTCPeerConnectionDelegate

extension NativeCallEngine: RTCPeerConnectionDelegate {
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}

    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, peerConnection === self.pc else { return }
            self.makeOffer()
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        let c: [String: Any] = ["candidate": candidate.sdp, "sdpMLineIndex": Int(candidate.sdpMLineIndex), "sdpMid": candidate.sdpMid ?? "0"]
        DispatchQueue.main.async { [weak self] in
            guard let self = self, peerConnection === self.pc else { return }
            self.sentCandidates.append(c)
            self.send("cand", c)
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, peerConnection === self.pc else { return }
            self.connectionChanged(newState)
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didStartReceivingOn transceiver: RTCRtpTransceiver) {
        guard transceiver.mediaType == .video, let track = transceiver.receiver.track as? RTCVideoTrack else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, peerConnection === self.pc else { return }
            self.remoteVideo = track
            self.onRemoteVideo?(track)
        }
    }
}
