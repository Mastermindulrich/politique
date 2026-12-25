import AVFoundation
import AVKit
import Capacitor
import Foundation
import StoreKit
import UIKit
import UserNotifications
import WidgetKit

/// Small native touches driven by the page (window.Capacitor plugin "PolitiqueShell", see
/// app/components/shell/in-app.tsx and lib/native.ts on the site): the page's resolved theme, and
/// the number on the app icon.
@objc(PolitiqueShellPlugin)
public class PolitiqueShellPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PolitiqueShellPlugin"
    public let jsName = "PolitiqueShell"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setTheme", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setBadge", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "haptic", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "primeHaptics", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestReview", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setDeviceToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "callAudio", returnType: CAPPluginReturnPromise),
    ]

    /// Set by MainViewController.
    var onTheme: ((Bool) -> Void)?

    /// The Taptic Engine only answers a generator that was woken shortly before. Building one for
    /// each tap (what the stock Haptics plugin does) often gives nothing at all, so the generators
    /// are kept here, woken when the page loads and woken again after every tap.
    private lazy var light = UIImpactFeedbackGenerator(style: .light)
    private lazy var medium = UIImpactFeedbackGenerator(style: .medium)
    private lazy var heavy = UIImpactFeedbackGenerator(style: .heavy)
    private lazy var rigid: UIImpactFeedbackGenerator = {
        if #available(iOS 13.0, *) { return UIImpactFeedbackGenerator(style: .rigid) }
        return UIImpactFeedbackGenerator(style: .heavy)
    }()
    private lazy var selection = UISelectionFeedbackGenerator()
    private lazy var notice = UINotificationFeedbackGenerator()

    /// Wake the engine, so the first tap of the session is felt like the others.
    @objc func primeHaptics(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.prepareAll() }
        call.resolve()
    }

    private func prepareAll() {
        light.prepare()
        medium.prepare()
        heavy.prepare()
        rigid.prepare()
        selection.prepare()
        notice.prepare()
    }

    /// One tap felt in the hand. `style`: light, medium, heavy, rigid, selection, success, warning, error.
    @objc func haptic(_ call: CAPPluginCall) {
        let style = (call.getString("style") ?? "light").lowercased()
        DispatchQueue.main.async {
            switch style {
            case "selection":
                self.selection.selectionChanged()
                self.selection.prepare()
            case "success":
                self.notice.notificationOccurred(.success)
                self.notice.prepare()
            case "warning":
                self.notice.notificationOccurred(.warning)
                self.notice.prepare()
            case "error":
                self.notice.notificationOccurred(.error)
                self.notice.prepare()
            case "medium":
                self.medium.impactOccurred()
                self.medium.prepare()
            case "heavy":
                self.heavy.impactOccurred()
                self.heavy.prepare()
            case "rigid":
                self.rigid.impactOccurred()
                self.rigid.prepare()
            default:
                self.light.impactOccurred()
                self.light.prepare()
            }
        }
        call.resolve()
    }

    /// Apple's own "Enjoying POLITIQUE?" rating card. The site decides when to ask (a good moment,
    /// a few times a year at most); iOS decides whether the card really shows (at most 3 times a
    /// year per person, never in TestFlight), so a call is never guaranteed to show anything.
    @objc func requestReview(_ call: CAPPluginCall) {
        Task { @MainActor in
            let scene = UIApplication.shared.connectedScenes
                .first { $0.activationState == .foregroundActive } as? UIWindowScene
            if let scene = scene {
                if #available(iOS 16.0, *) {
                    AppStore.requestReview(in: scene)
                } else {
                    SKStoreReviewController.requestReview(in: scene)
                }
            }
            call.resolve(["asked": scene != nil])
        }
    }

    /// Opens POLITIQUE's page in the iPhone's Settings (page "notifications": its notification
    /// settings), for a member who once said no to notifications, the camera or the microphone.
    @objc func openSettings(_ call: CAPPluginCall) {
        let page = call.getString("page") ?? ""
        Task { @MainActor in
            var target = UIApplication.openSettingsURLString
            if page == "notifications", #available(iOS 16.0, *) {
                target = UIApplication.openNotificationSettingsURLString
            }
            guard let url = URL(string: target) else {
                call.reject("no settings page")
                return
            }
            UIApplication.shared.open(url) { opened in call.resolve(["opened": opened]) }
        }
    }

    /// The token the widgets and the share sheet act with (sent by the site after each launch, empty
    /// on sign-out). The widgets are refreshed at once, so they follow a sign-in or sign-out.
    @objc func setDeviceToken(_ call: CAPPluginCall) {
        let token = call.getString("token") ?? ""
        let changed = PolitiqueShared.token() != (token.isEmpty ? nil : token)
        PolitiqueShared.saveToken(token)
        if let lang = call.getString("lang"), !lang.isEmpty { PolitiqueShared.saveLang(lang) }
        WidgetCenter.shared.reloadAllTimelines()
        if !token.isEmpty {
            // Both need the device token: send what waited for it.
            LiveActivities.resend()
            AppAttester.runIfNeeded()
        }
        call.resolve(["changed": changed])
    }

    /// Sound during a call (app/components/call): "state" says where the sound goes, "speaker"
    /// switches between the earpiece and the loudspeaker, "picker" opens iPhone's own list of
    /// outputs (AirPods, car, speaker), "micModes" opens iPhone's Mic Mode panel (Standard, Voice
    /// Isolation, Wide Spectrum). Older app builds don't have this method: the page hides the buttons.
    @objc func callAudio(_ call: CAPPluginCall) {
        let action = call.getString("action") ?? "state"
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            let session = AVAudioSession.sharedInstance()
            switch action {
            case "speaker":
                // The app's own engine keeps the choice for the whole call; web calls only move the sound.
                if NativeCallEngine.shared.active { NativeCallEngine.shared.setSpeaker(on) }
                else { try? session.overrideOutputAudioPort(on ? .speaker : .none) }
            case "picker":
                let picker = AVRoutePickerView(frame: .zero)
                picker.isHidden = true
                self.bridge?.viewController?.view.addSubview(picker)
                if let button = picker.subviews.compactMap({ $0 as? UIButton }).first {
                    button.sendActions(for: .touchUpInside)
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { picker.removeFromSuperview() }
            case "micModes":
                if #available(iOS 15.0, *) {
                    AVCaptureDevice.showSystemUserInterface(.microphoneModes)
                }
            default:
                break
            }
            let outputs = session.currentRoute.outputs.map { $0.portType }
            let external = outputs.contains { NativeCallEngine.headsets.contains($0) }
            var mode = "standard"
            if #available(iOS 15.0, *) {
                switch AVCaptureDevice.activeMicrophoneMode {
                case .voiceIsolation: mode = "voiceIsolation"
                case .wideSpectrum: mode = "wideSpectrum"
                default: mode = "standard"
                }
            }
            call.resolve([
                "speaker": outputs.contains(.builtInSpeaker),
                "external": external,
                "headset": external,
                "output": session.currentRoute.outputs.first?.portName ?? "",
                "micMode": mode,
            ])
        }
    }

    @objc func setTheme(_ call: CAPPluginCall) {
        let dark = call.getBool("dark") ?? false
        DispatchQueue.main.async { self.onTheme?(dark) }
        call.resolve()
    }

    /// The app icon shows what is still unread in the app (pushes set it while the app is closed).
    /// At zero the notifications left in Notification Center go too: everything has been seen.
    @objc func setBadge(_ call: CAPPluginCall) {
        let count = max(0, call.getInt("count") ?? 0)
        DispatchQueue.main.async {
            let center = UNUserNotificationCenter.current()
            if #available(iOS 16.0, *) {
                center.setBadgeCount(count) { _ in }
            } else {
                UIApplication.shared.applicationIconBadgeNumber = count
            }
            if count == 0 { center.removeAllDeliveredNotifications() }
        }
        call.resolve()
    }
}
