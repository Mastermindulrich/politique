import AVFoundation
import UIKit
import WebRTC

/// The live publisher in the app (the streamer, or a guest on screen): the camera and microphone are
/// sent to Cloudflare from here, not from the web view. The page keeps the room (comments, guests,
/// the server's offer/answer through /api/live) and hands us the descriptions; the picture is drawn
/// by NativeCallViews under the transparent page. A page reload, a heavy photo or a WebKit crash no
/// longer cuts the live: the camera keeps sending, and the page picks the live up again with
/// `current()` (its `tag` says which live it was).
///
/// Same layers as lib/live-client.ts (simulcast a/b/c, best first), VP8 first so the phone makes
/// all versions itself (the hardware H.264 encoder makes only one).
final class NativeLive: NSObject, RTCPeerConnectionDelegate {
    static let shared = NativeLive()

    /// "live" events for the page: {state: "connected" | "lost" | "stopped", ...}.
    var onEvent: (([String: Any]) -> Void)?

    private(set) var open = false
    private var role = "host"
    private var maxHeight = 720
    private var front = true
    private var micOn = true
    private var tag: [String: Any]?
    private var connected = false

    private var audioTrack: RTCAudioTrack?
    private var videoSource: RTCVideoSource?
    private var videoTrack: RTCVideoTrack?
    private var capturer: RTCCameraVideoCapturer?
    /// Video effects, between the camera and `videoSource`.
    private var effects: RTCVideoCapturerDelegate?
    /// Brings the camera back when iOS or another app took it.
    private lazy var camWatch = CameraWatch(
        wanted: { [weak self] in self.map { $0.open && $0.capturer != nil } ?? false },
        allowed: { UIApplication.shared.applicationState != .background },
        restart: { [weak self] in self?.restartCamera() },
        changed: {})
    private var pc: RTCPeerConnection?
    private var videoTx: RTCRtpTransceiver?
    private var audioTx: RTCRtpTransceiver?
    private var gatheredDone: (() -> Void)?
    private var lostTimer: Timer?
    private var watchTimer: Timer?
    /// The camera size this phone can carry at its present heat.
    private lazy var heat = CaptureHeat { [weak self] in
        guard let self = self, self.open else { return }
        self.startCamera()
    }

    private var factory: RTCPeerConnectionFactory { NativeCallEngine.shared.factory }

    // MARK: camera and microphone

    /// Camera and microphone on, the preview in the page's "local" slot. Returns an error code or nil.
    func openCapture(front: Bool, maxHeight: Int, mic: Bool) -> String? {
        dispatchPrecondition(condition: .onQueue(.main))
        if NativeCallEngine.shared.active { return "busy" }
        if open {
            // The page asked again (reload, or the go-live screen came back): same camera.
            self.micOn = mic
            audioTrack?.isEnabled = mic
            return nil
        }
        guard AVCaptureDevice.authorizationStatus(for: .video) == .authorized,
              AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else { return "denied" }
        self.front = front
        self.maxHeight = maxHeight == 1080 ? 1080 : 720
        self.micOn = mic
        activateAudio()
        let ac = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: [
            "googEchoCancellation": "true", "googNoiseSuppression": "true", "googAutoGainControl": "true", "googHighpassFilter": "true",
        ])
        let a = factory.audioTrack(with: factory.audioSource(with: ac), trackId: "la0")
        a.isEnabled = mic
        audioTrack = a
        let src = factory.videoSource()
        videoSource = src
        videoTrack = factory.videoTrack(with: src, trackId: "lv0")
        let through = VideoEffects.shared.link(to: src)
        effects = through
        camWatch.next = through
        capturer = RTCCameraVideoCapturer(delegate: camWatch)
        open = true
        UIApplication.shared.isIdleTimerDisabled = true
        startCamera()
        return nil
    }

    private func startCamera() {
        guard let cap = capturer else { return }
        let devices = RTCCameraVideoCapturer.captureDevices()
        let want: AVCaptureDevice.Position = front ? .front : .back
        guard let device = devices.first(where: { $0.position == want }) ?? devices.first else { return }
        let formats = RTCCameraVideoCapturer.supportedFormats(for: device)
        func dims(_ f: AVCaptureDevice.Format) -> CMVideoDimensions { CMVideoFormatDescriptionGetDimensions(f.formatDescription) }
        let size = heat.size(lines: maxHeight)
        let tw = size.width, th = size.height
        let fit = formats.filter { Int(dims($0).width) <= tw && Int(dims($0).height) <= th }
        let format = fit.min(by: { abs(Int(dims($0).width) - tw) + abs(Int(dims($0).height) - th) < abs(Int(dims($1).width) - tw) + abs(Int(dims($1).height) - th) }) ?? formats.last
        guard let fmt = format else { return }
        let maxFps = fmt.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 30
        camWatch.begin(cap.captureSession)
        cap.startCapture(with: device, format: fmt, fps: Int(min(Double(size.fps), maxFps))) { [weak self] error in
            DispatchQueue.main.async {
                guard let self = self, self.open else { return }
                if error != nil { self.camWatch.lost("start-failed") }
                NativeCallEngine.shared.onLocalVideo?(self.videoTrack, self.front)
            }
        }
    }

    /// Front or back camera. Returns the camera now in use.
    func flip(front: Bool) -> Bool {
        guard open, front != self.front else { return self.front }
        self.front = front
        restartCamera()
        return front
    }

    private func restartCamera() {
        capturer?.stopCapture { [weak self] in
            DispatchQueue.main.async { if self?.open == true { self?.startCamera() } }
        }
    }

    func setMic(_ on: Bool) {
        micOn = on
        audioTrack?.isEnabled = on
    }

    private func activateAudio() {
        let session = AVAudioSession.sharedInstance()
        let options: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP]
        // WebRTC applies its own settings when it starts the sound: give it the live's, or the
        // streamer's guests would move to the earpiece.
        let conf = RTCAudioSessionConfiguration.webRTC()
        conf.category = AVAudioSession.Category.playAndRecord.rawValue
        conf.categoryOptions = options
        conf.mode = AVAudioSession.Mode.videoChat.rawValue
        RTCAudioSessionConfiguration.setWebRTC(conf)
        try? session.setCategory(.playAndRecord, mode: .videoChat, options: options)
        try? session.setActive(true)
        let rtc = RTCAudioSession.sharedInstance()
        rtc.audioSessionDidActivate(session)
        rtc.isAudioEnabled = true
    }

    private func deactivateAudio() {
        let session = AVAudioSession.sharedInstance()
        let rtc = RTCAudioSession.sharedInstance()
        rtc.isAudioEnabled = false
        rtc.audioSessionDidDeactivate(session)
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: connection

    /// Our offer for Cloudflare, once the phone has listed its network paths (at most 1.5 s).
    /// `done(sdp, tracks)`; sdp nil when something failed.
    func offer(ice: [RTCIceServer], role: String, done: @escaping (String?, [[String: String]]) -> Void) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard open, let v = videoTrack, let a = audioTrack else { done(nil, []); return }
        dropConnection()
        self.role = role == "guest" ? "guest" : "host"
        let config = RTCConfiguration()
        config.iceServers = ice
        config.bundlePolicy = .maxBundle
        config.rtcpMuxPolicy = .require
        config.sdpSemantics = .unifiedPlan
        config.continualGatheringPolicy = .gatherOnce
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: ["DtlsSrtpKeyAgreement": "true"])
        guard let p = factory.peerConnection(with: config, constraints: constraints, delegate: self) else { done(nil, []); return }
        pc = p
        let vi = RTCRtpTransceiverInit()
        vi.direction = .sendOnly
        vi.streamIds = ["live"]
        vi.sendEncodings = layers()
        videoTx = p.addTransceiver(with: v, init: vi)
        let ai = RTCRtpTransceiverInit()
        ai.direction = .sendOnly
        ai.streamIds = ["live"]
        audioTx = p.addTransceiver(with: a, init: ai)
        let media = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        p.offer(for: media) { [weak self] sdp, err in
            DispatchQueue.main.async {
                guard let self = self, self.pc === p, let sdp = sdp, err == nil else { done(nil, []); return }
                let tuned = RTCSessionDescription(type: .offer, sdp: NativeLive.preferVP8(sdp.sdp))
                p.setLocalDescription(tuned) { err in
                    DispatchQueue.main.async {
                        guard self.pc === p, err == nil else { done(nil, []); return }
                        self.whenGathered(p) {
                            var tracks: [[String: String]] = []
                            if let mid = self.videoTx?.mid, !mid.isEmpty { tracks.append(["mid": mid, "kind": "video"]) }
                            if let mid = self.audioTx?.mid, !mid.isEmpty { tracks.append(["mid": mid, "kind": "audio"]) }
                            done(p.localDescription?.sdp, tracks)
                        }
                    }
                }
            }
        }
    }

    /// VP8 first on the video line: the phone's VP8 encoder makes every version of the picture
    /// itself (simulcast); the hardware H.264 one makes only the first.
    static func preferVP8(_ sdp: String) -> String {
        var lines = sdp.components(separatedBy: "\r\n")
        guard let rtpmap = lines.first(where: { $0.hasPrefix("a=rtpmap:") && $0.uppercased().contains(" VP8/90000") }),
              let pt = rtpmap.dropFirst("a=rtpmap:".count).split(separator: " ").first.map(String.init),
              let i = lines.firstIndex(where: { $0.hasPrefix("m=video ") }) else { return sdp }
        var parts = lines[i].split(separator: " ").map(String.init)
        guard parts.count > 3, let at = parts[3...].firstIndex(of: pt) else { return sdp }
        parts.remove(at: at)
        parts.insert(pt, at: 3)
        lines[i] = parts.joined(separator: " ")
        return lines.joined(separator: "\r\n")
    }

    /// The same versions as the web (lib/live-client.ts LAYERS).
    private func layers() -> [RTCRtpEncodingParameters] {
        func layer(_ rid: String, _ bps: Int, _ fps: Int, _ down: Double) -> RTCRtpEncodingParameters {
            let e = RTCRtpEncodingParameters()
            e.rid = rid
            e.isActive = true
            e.maxBitrateBps = NSNumber(value: bps)
            e.maxFramerate = NSNumber(value: fps)
            e.scaleResolutionDownBy = NSNumber(value: down)
            return e
        }
        if role == "guest" { return [layer("b", 1_000_000, 30, 1), layer("c", 200_000, 20, 4)] }
        if maxHeight == 1080 { return [layer("a", 3_000_000, 30, 1), layer("b", 1_000_000, 30, 2), layer("c", 300_000, 20, 4)] }
        return [layer("a", 1_800_000, 30, 1), layer("b", 700_000, 30, 2), layer("c", 200_000, 20, 4)]
    }

    private func whenGathered(_ p: RTCPeerConnection, _ go: @escaping () -> Void) {
        if p.iceGatheringState == .complete { go(); return }
        var fired = false
        let once = { if !fired { fired = true; go() } }
        gatheredDone = once
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            if self?.pc === p { self?.gatheredDone = nil }
            once()
        }
    }

    /// Cloudflare's answer. `done(ok)`.
    func answer(_ sdp: String, tag: [String: Any]?, done: @escaping (Bool) -> Void) {
        guard let p = pc else { done(false); return }
        if let tag = tag { self.tag = tag }
        p.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: sdp)) { [weak self] err in
            DispatchQueue.main.async {
                guard let self = self, self.pc === p else { done(false); return }
                if err != nil { done(false); return }
                // A connection that never comes up (the request passes, the video does not) is lost too.
                self.watchTimer?.invalidate()
                self.watchTimer = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
                    guard let self = self, self.pc === p, !self.connected else { return }
                    self.lost()
                }
                done(true)
            }
        }
    }

    private func lost() {
        connected = false
        onEvent?(["state": "lost"])
    }

    private func dropConnection() {
        lostTimer?.invalidate()
        watchTimer?.invalidate()
        lostTimer = nil
        watchTimer = nil
        gatheredDone = nil
        connected = false
        pc?.close()
        pc = nil
        videoTx = nil
        audioTx = nil
    }

    /// The live ended, or this phone left the screen: everything stops.
    func stop(emit: Bool = false) {
        dispatchPrecondition(condition: .onQueue(.main))
        guard open else { return }
        dropConnection()
        heat.stop()
        camWatch.end()
        camWatch.next = nil
        capturer?.stopCapture()
        capturer = nil
        effects = nil
        VideoEffects.shared.clear()
        videoSource = nil
        videoTrack = nil
        audioTrack = nil
        open = false
        tag = nil
        NativeCallEngine.shared.onLocalVideo?(nil, false)
        deactivateAudio()
        UIApplication.shared.isIdleTimerDisabled = false
        if emit { onEvent?(["state": "stopped"]) }
    }

    /// What the page needs to pick the live up again after a reload.
    func snapshot() -> [String: Any] {
        var s: [String: Any] = ["open": open, "connected": connected, "role": role, "facing": front ? "user" : "environment", "mic": micOn, "maxHeight": maxHeight]
        if let tag = tag { s["tag"] = tag }
        return s
    }

    // MARK: RTCPeerConnectionDelegate

    func peerConnection(_ p: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        DispatchQueue.main.async {
            guard self.pc === p else { return }
            self.lostTimer?.invalidate()
            switch newState {
            case .connected:
                self.connected = true
                self.watchTimer?.invalidate()
                self.onEvent?(["state": "connected"])
            case .failed:
                self.lost()
            case .disconnected:
                // Often heals by itself (a tunnel, a lift): give it a few seconds.
                self.lostTimer = Timer.scheduledTimer(withTimeInterval: 6, repeats: false) { [weak self] _ in
                    guard let self = self, self.pc === p, p.connectionState == .disconnected else { return }
                    self.lost()
                }
            default:
                break
            }
        }
    }

    func peerConnection(_ p: RTCPeerConnection, didChange newState: RTCIceGatheringState) {
        guard newState == .complete else { return }
        DispatchQueue.main.async {
            guard self.pc === p else { return }
            let go = self.gatheredDone
            self.gatheredDone = nil
            go?()
        }
    }

    func peerConnection(_ p: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ p: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ p: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ p: RTCPeerConnection) {}
    func peerConnection(_ p: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ p: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ p: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ p: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}
