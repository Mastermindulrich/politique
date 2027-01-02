import AVFoundation
import CallKit
import Foundation
import PushKit
import UIKit

/// Incoming calls on iPhone: PushKit VoIP pushes wake the app and CallKit shows the native
/// ringing screen, even on a locked phone. The server sends the VoIP push (lib/native-push.ts);
/// the site picks the call up once the app is open (app/components/call/call-provider.tsx).
///
/// Apple requires every VoIP push to report a call to CallKit right away, so the server sends
/// one VoIP push per call (the first ring only).
final class CallManager: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
    static let shared = CallManager()

    /// Same as RING_TIMEOUT on the site, plus a little margin.
    private let ringSeconds: TimeInterval = 50

    /// Longest a call answered on the CallKit screen may take to start (cold launch on a slow network).
    private let pickUpSeconds: TimeInterval = 45

    private var registry: PKPushRegistry?
    private let provider: CXProvider
    private let controller = CXCallController()
    private var calls: [UUID: [String: Any]] = [:]
    private var pendingAnswer: [String: Any]?

    private(set) var voipToken: String?
    var onToken: ((String) -> Void)?
    var onAnswer: (([String: Any]) -> Void)?
    var onEnd: ((String) -> Void)?
    /// A call rang while the app was on screen: the page rings, and checks that it can hear the caller.
    var onPush: ((String) -> Void)?

    override init() {
        let config: CXProviderConfiguration
        if #available(iOS 14.0, *) {
            config = CXProviderConfiguration()
        } else {
            config = CXProviderConfiguration(localizedName: "POLITIQUE")
        }
        config.supportsVideo = true
        config.maximumCallGroups = 1
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = false
        // The button that brings the member back to POLITIQUE on the lock-screen and in-call screens
        // (a 40 pt white-on-transparent template, Assets.xcassets/CallKitIcon).
        config.iconTemplateImageData = UIImage(named: "CallKitIcon")?.pngData()
        provider = CXProvider(configuration: config)
        super.init()
        provider.setDelegate(self, queue: nil)
    }

    func start() {
        guard registry == nil else { return }
        let r = PKPushRegistry(queue: .main)
        r.delegate = self
        r.desiredPushTypes = [.voIP]
        registry = r
    }

    // MARK: PushKit

    func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        voipToken = token
        onToken?(token)
    }

    func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        voipToken = nil
    }

    func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
        let d = payload.dictionaryPayload
        let callId = d["call_id"] as? String ?? UUID().uuidString
        let uuid = UUID(uuidString: callId) ?? UUID()
        let caller = d["caller"] as? String ?? "POLITIQUE"
        let video = (d["video"] as? Bool) ?? ((d["video"] as? String) == "1")
        if calls[uuid] == nil { calls[uuid] = ["call_id": callId, "url": d["url"] as? String ?? "/messages"] }

        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: caller)
        update.localizedCallerName = caller
        update.hasVideo = video
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false

        // The caller gave up: stop ringing. iOS 13+ terminates an app whose VoIP push does not report
        // an incoming call, and stops delivering VoIP pushes to repeat offenders, so this push gets
        // its own reported-then-ended call even when the ringing call is simply ended.
        if (d["type"] as? String) == "call_cancel" {
            if let info = calls[uuid], info["reported"] != nil {
                if info["answered"] == nil {
                    provider.reportCall(with: uuid, endedAt: nil, reason: .remoteEnded)
                    calls[uuid] = nil
                }
                reportAndEnd(UUID(), update, completion)
                return
            }
            calls[uuid] = nil
            reportAndEnd(uuid, update, completion)
            return
        }
        // A second ring push for a call already on screen: same rule, a throwaway reported call.
        if calls[uuid]?["reported"] != nil {
            reportAndEnd(UUID(), update, completion)
            return
        }

        // The app is open: the page rings by itself, so the CallKit screen is not needed.
        if UIApplication.shared.applicationState == .active {
            calls[uuid] = nil
            reportAndEnd(uuid, update, completion)
            onPush?(callId)
            return
        }

        calls[uuid]?["reported"] = true
        provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] error in
            if error == nil, let self = self {
                DispatchQueue.main.asyncAfter(deadline: .now() + self.ringSeconds) { self.unanswered(uuid) }
            }
            completion()
        }
    }

    private func reportAndEnd(_ uuid: UUID, _ update: CXCallUpdate, _ completion: @escaping () -> Void) {
        provider.reportNewIncomingCall(with: uuid, update: update) { [weak self] _ in
            self?.provider.reportCall(with: uuid, endedAt: nil, reason: .remoteEnded)
            completion()
        }
    }

    private func unanswered(_ uuid: UUID) {
        guard let info = calls[uuid], info["answered"] == nil else { return }
        provider.reportCall(with: uuid, endedAt: nil, reason: .unanswered)
        calls[uuid] = nil
    }

    // MARK: CallKit

    func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        guard var info = calls[action.callUUID] else {
            action.fail()
            return
        }
        info["answered"] = true
        calls[action.callUUID] = info
        pendingAnswer = info
        onAnswer?(info)
        action.fulfill()
        let uuid = action.callUUID
        DispatchQueue.main.asyncAfter(deadline: .now() + pickUpSeconds) { [weak self] in self?.neverPickedUp(uuid) }
    }

    /// Answered on the CallKit screen, but the call never started: the page could not load (no
    /// network) or the caller had already gone. The system call screen must not stay on a dead call.
    private func neverPickedUp(_ uuid: UUID) {
        guard let info = calls[uuid], info["native"] == nil, info["page"] == nil else { return }
        provider.reportCall(with: uuid, endedAt: nil, reason: .failed)
        calls[uuid] = nil
        if (pendingAnswer?["call_id"] as? String) == (info["call_id"] as? String) { pendingAnswer = nil }
        if let id = info["call_id"] as? String { onEnd?(id) }
    }

    /// The page runs this call with its own engine (the app's could not take it): it is alive.
    func pageRuns(callId: String) {
        guard let uuid = calls.first(where: { ($0.value["call_id"] as? String) == callId })?.key else { return }
        calls[uuid]?["page"] = true
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        let info = calls[action.callUUID]
        let id = info?["call_id"] as? String
        calls[action.callUUID] = nil
        // Refused on the ringing screen: the caller hears it now, page or no page (on a locked phone
        // there is none, and the caller rang on for 45 s).
        if let id = id, info?["reported"] != nil, info?["answered"] == nil { tellDeclined(id, url: info?["url"] as? String) }
        // Ended from the system (Dynamic Island, lock screen, headset button, another call taking
        // over): the native engine hangs up itself, the page only hears about it.
        let engine = NativeCallEngine.shared
        if let id = id, engine.active, engine.options?.callId == id {
            engine.finish(reason: "ended", sendHangup: true, site: "callkit")
        }
        if let id = id { onEnd?(id) }
        action.fulfill()
    }

    /// POST /api/app/decline {call, conversation} with the device token (Android: CallActionReceiver.java).
    /// Hearing it twice, from here and from the page, changes nothing for the caller.
    private func tellDeclined(_ callId: String, url: String?, tries: Int = 3) {
        guard let path = url?.split(separator: "?").first, path.hasPrefix("/messages/"),
              let conversation = path.split(separator: "/").last.map({ String($0) }), UUID(uuidString: conversation) != nil,
              var req = PolitiqueShared.request("/api/app/decline", method: "POST") else { return }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["call": callId, "conversation": conversation])
        var task: UIBackgroundTaskIdentifier = .invalid
        let over = {
            if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "politique-decline") { over() }
        URLSession.shared.dataTask(with: req) { [weak self] _, res, _ in
            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
            DispatchQueue.main.async {
                guard code == 0 || code >= 500, tries > 1 else { over(); return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
                    self?.tellDeclined(callId, url: url, tries: tries - 1)
                    over()
                }
            }
        }.resume()
    }

    /// Our own outgoing calls (and calls answered inside the app) are started through CallKit too.
    func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: nil)
        action.fulfill()
    }

    /// The mute button on the system call screen (or a headset).
    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        let engine = NativeCallEngine.shared
        if let id = calls[action.callUUID]?["call_id"] as? String, engine.options?.callId == id {
            engine.setMic(!action.isMuted, fromSystem: true)
        }
        action.fulfill()
    }

    func providerDidReset(_ provider: CXProvider) {
        calls.removeAll()
        pendingAnswer = nil
        audioActive = false
        if NativeCallEngine.shared.active { NativeCallEngine.shared.finish(reason: "failed", sendHangup: true, site: "callkit-reset") }
    }

    /// CallKit owns the audio session: the engine only plays and records once it is handed over.
    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        audioActive = true
        NativeCallEngine.shared.audioActivated(audioSession)
    }

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        audioActive = false
        NativeCallEngine.shared.audioDeactivated(audioSession)
    }

    // MARK: Called by the native engine (NativeCallEngine)

    private(set) var audioActive = false

    /// The engine took over a call. A call answered on the CallKit screen is already there; any other
    /// (outgoing, or answered inside the open app) is started through CallKit, so the system always
    /// knows we are on a call: audio priority, Bluetooth, the green pill, a phone call arriving.
    func adoptNativeCall(uuid: UUID, callId: String, name: String, video: Bool) {
        if var info = calls[uuid] {
            info["native"] = true
            calls[uuid] = info
            return
        }
        calls[uuid] = ["call_id": callId, "answered": true, "native": true, "outgoing": true]
        let handle = CXHandle(type: .generic, value: name.isEmpty ? "POLITIQUE" : name)
        let start = CXStartCallAction(call: uuid, handle: handle)
        start.isVideo = video
        controller.request(CXTransaction(action: start)) { [weak self] error in
            guard let self = self else { return }
            if error != nil {
                // CallKit refused (a phone call is on, or the system is busy): the call goes on
                // without the system screen, as the web engine did.
                DispatchQueue.main.async {
                    self.calls[uuid] = nil
                    if NativeCallEngine.shared.options?.callId == callId { NativeCallEngine.shared.activateOwnAudio() }
                }
                return
            }
            let update = CXCallUpdate()
            update.remoteHandle = handle
            update.localizedCallerName = name
            update.hasVideo = video
            update.supportsHolding = false
            update.supportsGrouping = false
            update.supportsUngrouping = false
            update.supportsDTMF = false
            self.provider.reportCall(with: uuid, updated: update)
        }
    }

    /// The media is flowing: the system call timer starts now.
    func reportConnected(callId: String) {
        guard let entry = calls.first(where: { ($0.value["call_id"] as? String) == callId }) else { return }
        if entry.value["outgoing"] != nil { provider.reportOutgoingCall(with: entry.key, connectedAt: nil) }
    }

    func setMuted(callId: String, muted: Bool) {
        guard let uuid = calls.first(where: { ($0.value["call_id"] as? String) == callId })?.key else { return }
        controller.request(CXTransaction(action: CXSetMutedCallAction(call: uuid, muted: muted))) { _ in }
    }

    /// The engine finished. Ended by the other side or the network: tell CallKit. Ended here:
    /// ask CallKit to end it (its delegate then finds the engine already stopped).
    func nativeCallEnded(callId: String, remote: Bool) {
        guard let uuid = calls.first(where: { ($0.value["call_id"] as? String) == callId })?.key else { return }
        calls[uuid] = nil
        if remote {
            provider.reportCall(with: uuid, endedAt: nil, reason: .remoteEnded)
        } else {
            controller.request(CXTransaction(action: CXEndCallAction(call: uuid))) { [weak self] error in
                if error != nil { self?.provider.reportCall(with: uuid, endedAt: nil, reason: .remoteEnded) }
            }
        }
    }

    // MARK: Called by the site (PolitiqueCallPlugin)

    /// A call answered on the CallKit screen before the site was ready to hear about it.
    func consumePendingAnswer() -> [String: Any]? {
        let p = pendingAnswer
        pendingAnswer = nil
        return p
    }

    /// The site finished the call (hung up, declined in the page, or the caller gave up).
    func endCall(callId: String) {
        guard let uuid = calls.first(where: { ($0.value["call_id"] as? String) == callId })?.key else { return }
        if calls[uuid]?["answered"] == nil {
            provider.reportCall(with: uuid, endedAt: nil, reason: .remoteEnded)
            calls[uuid] = nil
            return
        }
        controller.request(CXTransaction(action: CXEndCallAction(call: uuid))) { _ in }
    }
}
