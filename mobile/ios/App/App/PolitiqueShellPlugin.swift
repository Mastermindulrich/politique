import Capacitor
import Foundation
import UIKit
import UserNotifications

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
    ]

    /// Set by MainViewController.
    var onTheme: ((Bool) -> Void)?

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
