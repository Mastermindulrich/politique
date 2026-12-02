import Capacitor
import Foundation

/// Small native touches driven by the page (window.Capacitor plugin "PolitiqueShell", see
/// app/components/shell/in-app.tsx on the site): the page's resolved theme, the end of a pull-to-refresh.
@objc(PolitiqueShellPlugin)
public class PolitiqueShellPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PolitiqueShellPlugin"
    public let jsName = "PolitiqueShell"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setTheme", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endRefresh", returnType: CAPPluginReturnPromise),
    ]

    /// Set by MainViewController.
    var onTheme: ((Bool) -> Void)?
    var onEndRefresh: (() -> Void)?

    @objc func setTheme(_ call: CAPPluginCall) {
        let dark = call.getBool("dark") ?? false
        DispatchQueue.main.async { self.onTheme?(dark) }
        call.resolve()
    }

    @objc func endRefresh(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.onEndRefresh?() }
        call.resolve()
    }
}
