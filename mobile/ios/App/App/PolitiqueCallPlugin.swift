import Capacitor
import Foundation

/// Bridge between the site and CallManager (window.Capacitor plugin "PolitiqueCall", see lib/native-call.ts).
@objc(PolitiqueCallPlugin)
public class PolitiqueCallPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PolitiqueCallPlugin"
    public let jsName = "PolitiqueCall"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getVoipToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumePendingAnswer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endCall", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pageRuns", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        let manager = CallManager.shared
        manager.onToken = { [weak self] token in self?.notifyListeners("voipToken", data: ["token": token]) }
        manager.onAnswer = { [weak self] info in self?.notifyListeners("callAnswered", data: info) }
        manager.onPush = { [weak self] id in self?.notifyListeners("callPush", data: ["call_id": id]) }
        manager.onEnd = { [weak self] id in self?.notifyListeners("callEnded", data: ["call_id": id]) }
    }

    @objc func getVoipToken(_ call: CAPPluginCall) {
        if let token = CallManager.shared.voipToken {
            call.resolve(["token": token])
        } else {
            call.resolve([:])
        }
    }

    @objc func consumePendingAnswer(_ call: CAPPluginCall) {
        call.resolve(CallManager.shared.consumePendingAnswer() ?? [:])
    }

    /// The page took a call answered on the CallKit screen with its own (web) engine.
    @objc func pageRuns(_ call: CAPPluginCall) {
        if let id = call.getString("callId") {
            DispatchQueue.main.async { CallManager.shared.pageRuns(callId: id) }
        }
        call.resolve()
    }

    @objc func endCall(_ call: CAPPluginCall) {
        if let id = call.getString("callId") {
            DispatchQueue.main.async { CallManager.shared.endCall(callId: id) }
        }
        call.resolve()
    }
}
