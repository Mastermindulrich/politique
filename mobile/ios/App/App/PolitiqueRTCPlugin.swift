import Capacitor
import Foundation
import AVKit
import WebRTC

/// The site's handle on the native call engine (window.Capacitor plugin "PolitiqueRTC", see
/// lib/native-rtc.ts). The page sets a call up (ringing, accept, decline, push) exactly as before,
/// then hands it over here: from then on the media, the signalling and CallKit are native, and the
/// page only draws the call screen and sends button presses. A page that reloads during a call
/// asks `current()` and shows the call screen again; the call itself never stops.
@objc(PolitiqueRTCPlugin)
public class PolitiqueRTCPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PolitiqueRTCPlugin"
    public let jsName = "PolitiqueRTC"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hangup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "detach", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCamera", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpeaker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "layout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stats", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setEffects", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "effects", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveOpen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveOffer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveAnswer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveMic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveCamera", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "liveCurrent", returnType: CAPPluginReturnPromise),
    ]

    /// Set by MainViewController: where the pictures go.
    var views: NativeCallViews?
    /// The web view's Larger Text zoom (page CSS pixels to screen points).
    var zoom: () -> CGFloat = { 1 }

    override public func load() {
        NativeCallEngine.shared.onEvent = { [weak self] name, data in
            DispatchQueue.main.async {
                if name == "ended" { self?.views?.hideAll() }
                self?.notifyListeners(name, data: data, retainUntilConsumed: name == "ended")
            }
        }
        NativeLive.shared.onEvent = { [weak self] data in
            DispatchQueue.main.async {
                if data["state"] as? String == "stopped" { self?.views?.hideAll() }
                self?.notifyListeners("live", data: data)
            }
        }
        VideoEffects.shared.onFail = { [weak self] in self?.notifyListeners("effects", data: ["state": "failed"]) }
    }

    @objc func info(_ call: CAPPluginCall) {
        call.resolve(["version": NativeCallEngine.version, "pip": AVPictureInPictureSupport.supported, "live": true, "effects": 1, "heals": 1])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard let callId = call.getString("callId"), let role = call.getString("role"),
              let deviceId = call.getString("deviceId"), let userId = call.getString("userId"),
              let realtimeURL = call.getString("realtimeUrl"), let anonKey = call.getString("anonKey"),
              role == "caller" || role == "callee" else {
            call.reject("missing options", "bad-options")
            return
        }
        let ice = Self.iceServers(call)
        guard !ice.isEmpty else {
            call.reject("no relay servers", "no-ice")
            return
        }
        let o = NativeCallEngine.Options(
            callId: callId, role: role, deviceId: deviceId, userId: userId,
            peerDevice: call.getString("peerDevice"), video: call.getBool("video") ?? false, ice: ice,
            realtimeURL: realtimeURL, anonKey: anonKey, peerName: call.getString("peerName") ?? "",
            peerAvatar: call.getString("peerAvatar"), conversationId: call.getString("conversationId"),
            group: call.getBool("group") ?? false, me: call.getObject("me").map { $0 as [String: Any] })
        PolitiqueRTCPlugin.askPermissions(video: o.video) {
            if let err = NativeCallEngine.shared.start(o) {
                call.reject(err, err)
            } else {
                call.resolve(NativeCallEngine.shared.snapshot())
            }
        }
    }

    /// Asks for the microphone (and the camera) when the member was never asked; `then` runs on the
    /// main thread whatever they answer, and the engine checks the result.
    static func askPermissions(video: Bool, then: @escaping () -> Void) {
        func ask(_ type: AVMediaType, _ next: @escaping () -> Void) {
            guard AVCaptureDevice.authorizationStatus(for: type) == .notDetermined else { next(); return }
            AVCaptureDevice.requestAccess(for: type) { _ in next() }
        }
        ask(.audio) {
            if video { ask(.video) { DispatchQueue.main.async(execute: then) } } else { DispatchQueue.main.async(execute: then) }
        }
    }

    @objc func current(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(NativeCallEngine.shared.snapshot()) }
    }

    @objc func hangup(_ call: CAPPluginCall) {
        let reason = call.getString("reason") ?? "ended"
        let site = call.getString("site") ?? "page"
        DispatchQueue.main.async {
            NativeCallEngine.shared.finish(reason: reason, sendHangup: true, site: site)
            call.resolve()
        }
    }

    @objc func detach(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            NativeCallEngine.shared.detach()
            self.views?.hideAll()
            call.resolve()
        }
    }

    @objc func setMic(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? true
        DispatchQueue.main.async { NativeCallEngine.shared.setMic(on); call.resolve() }
    }

    @objc func setCamera(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? true
        let front = call.getString("facing").map { $0 != "environment" }
        DispatchQueue.main.async { NativeCallEngine.shared.setCamera(on: on, front: front); call.resolve() }
    }

    @objc func setSpeaker(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? true
        DispatchQueue.main.async { NativeCallEngine.shared.setSpeaker(on); call.resolve() }
    }

    /// Signals the page still owns (reactions, the switch to a group call).
    @objc func send(_ call: CAPPluginCall) {
        guard let k = call.getString("k"), ["react", "upgrade", "media"].contains(k) else {
            call.reject("kind not allowed", "bad-kind")
            return
        }
        let d = call.getObject("d")
        DispatchQueue.main.async { NativeCallEngine.shared.sendFromPage(k, d.map { $0 as [String: Any] }); call.resolve() }
    }

    /// Where the call screen wants the pictures: {remote, local: {x, y, w, h, r, fill}, top}.
    @objc func layout(_ call: CAPPluginCall) {
        func slot(_ key: String) -> NativeCallViews.Slot? {
            guard let o = call.getObject(key) else { return nil }
            func n(_ k: String) -> CGFloat { CGFloat((o[k] as? NSNumber)?.doubleValue ?? 0) }
            let frame = CGRect(x: n("x"), y: n("y"), width: n("w"), height: n("h"))
            guard frame.width > 1, frame.height > 1 else { return nil }
            return NativeCallViews.Slot(frame: frame, radius: n("r"), fill: (o["fill"] as? Bool) ?? true)
        }
        let remote = slot("remote"), local = slot("local"), top = call.getBool("top") ?? false
        // Group calls: {group: {<device id>: slot}}.
        var group: [String: NativeCallViews.Slot] = [:]
        if let g = call.getObject("group") {
            for (device, raw) in g {
                guard let o = raw as? [String: Any] else { continue }
                func n(_ k: String) -> CGFloat { CGFloat((o[k] as? NSNumber)?.doubleValue ?? 0) }
                let frame = CGRect(x: n("x"), y: n("y"), width: n("w"), height: n("h"))
                if frame.width > 1, frame.height > 1 { group[device] = NativeCallViews.Slot(frame: frame, radius: n("r"), fill: (o["fill"] as? Bool) ?? true) }
            }
        }
        DispatchQueue.main.async {
            self.views?.layout(remote: remote, local: local, group: group, top: top, zoom: self.zoom())
            call.resolve()
        }
    }

    @objc func stats(_ call: CAPPluginCall) {
        DispatchQueue.main.async { NativeCallEngine.shared.stats { call.resolve($0) } }
    }
}

extension PolitiqueRTCPlugin {
    static func iceServers(_ call: CAPPluginCall) -> [RTCIceServer] {
        (call.getArray("ice") ?? []).compactMap { raw in
            guard let s = raw as? [String: Any] else { return nil }
            let urls = (s["urls"] as? [String]) ?? ((s["urls"] as? String).map { [$0] } ?? [])
            guard !urls.isEmpty else { return nil }
            return RTCIceServer(urlStrings: urls, username: s["username"] as? String, credential: s["credential"] as? String)
        }
    }

    // MARK: video effects (VideoEffects), for the camera of the call or the live

    /// {matrix, style, touch, low, blur, imageKey, image?, face, tag}: nativeLook in lib/call-effects.ts.
    @objc func setEffects(_ call: CAPPluginCall) {
        let o = (call.options as? [String: Any]) ?? [:]
        DispatchQueue.main.async {
            VideoEffects.shared.set(o) { err in
                if let err = err { call.reject(err, err) } else { call.resolve() }
            }
        }
    }

    /// The effect being shown, for a page that was reloaded.
    @objc func effects(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(["tag": VideoEffects.shared.tag]) }
    }

    // MARK: lives (NativeLive): the streamer's or a guest's camera, sent from the app

    @objc func liveOpen(_ call: CAPPluginCall) {
        let front = call.getString("facing") != "environment"
        let maxHeight = call.getInt("maxHeight") ?? 720
        let mic = call.getBool("mic") ?? true
        PolitiqueRTCPlugin.askPermissions(video: true) {
            if let err = NativeLive.shared.openCapture(front: front, maxHeight: maxHeight, mic: mic) {
                call.reject(err, err)
            } else {
                call.resolve(NativeLive.shared.snapshot())
            }
        }
    }

    @objc func liveOffer(_ call: CAPPluginCall) {
        let ice = Self.iceServers(call)
        let role = call.getString("role") ?? "host"
        DispatchQueue.main.async {
            NativeLive.shared.offer(ice: ice, role: role) { sdp, tracks in
                guard let sdp = sdp else { call.reject("offer failed", "failed"); return }
                call.resolve(["sdp": sdp, "tracks": tracks])
            }
        }
    }

    @objc func liveAnswer(_ call: CAPPluginCall) {
        guard let sdp = call.getString("sdp") else { call.reject("missing sdp", "bad-options"); return }
        let tag = call.getObject("tag").map { $0 as [String: Any] }
        DispatchQueue.main.async {
            NativeLive.shared.answer(sdp, tag: tag) { ok in ok ? call.resolve() : call.reject("answer failed", "failed") }
        }
    }

    @objc func liveMic(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? true
        DispatchQueue.main.async { NativeLive.shared.setMic(on); call.resolve() }
    }

    @objc func liveCamera(_ call: CAPPluginCall) {
        let front = call.getString("facing") != "environment"
        DispatchQueue.main.async {
            let now = NativeLive.shared.flip(front: front)
            call.resolve(["facing": now ? "user" : "environment"])
        }
    }

    @objc func liveStop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            NativeLive.shared.stop()
            self.views?.hideAll()
            call.resolve()
        }
    }

    @objc func liveCurrent(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(NativeLive.shared.snapshot()) }
    }
}

enum AVPictureInPictureSupport {
    static var supported: Bool {
        if #available(iOS 15.0, *) { return AVPictureInPictureController.isPictureInPictureSupported() }
        return false
    }
}
