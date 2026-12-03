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

    private var registry: PKPushRegistry?
    private let provider: CXProvider
    private let controller = CXCallController()
    private var calls: [UUID: [String: Any]] = [:]
    private var pendingAnswer: [String: Any]?

    private(set) var voipToken: String?
    var onToken: ((String) -> Void)?
    var onAnswer: (([String: Any]) -> Void)?
    var onEnd: ((String) -> Void)?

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
    }

    func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        if let id = calls[action.callUUID]?["call_id"] as? String { onEnd?(id) }
        calls[action.callUUID] = nil
        action.fulfill()
    }

    func providerDidReset(_ provider: CXProvider) {
        calls.removeAll()
        pendingAnswer = nil
    }

    func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {}

    func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {}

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
