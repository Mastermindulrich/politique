import AuthenticationServices
import Capacitor
import UIKit

/// "Continue with Google / Apple" in the app (lib/oauth.ts on the site).
///
/// Google refuses to sign people in inside an app's web view, so the page hands the sign-in
/// address to this plugin, which opens Apple's secure sign-in sheet (ASWebAuthenticationSession:
/// Safari's cookies, so a Google account already used on the iPhone is offered at once). The sheet
/// closes by itself when the provider sends the person back to com.politiqueci.app://auth?code=…,
/// and the page finishes the sign-in on the site.
@objc(PolitiqueAuthPlugin)
public class PolitiqueAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "PolitiqueAuthPlugin"
    public let jsName = "PolitiqueAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
    ]

    /// Kept alive while the sheet is open (it closes if nothing holds it).
    private var session: ASWebAuthenticationSession?

    /// `url`: the provider's https sign-in address. `scheme`: the app scheme it comes back on.
    /// Resolves `{ url }` with the address it came back on; rejects "cancelled" when the person closes it.
    @objc func start(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), url.scheme == "https",
              let scheme = call.getString("scheme"), !scheme.isEmpty, !scheme.contains(":") else {
            call.reject("invalid")
            return
        }
        DispatchQueue.main.async {
            self.session?.cancel()
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [weak self] back, error in
                DispatchQueue.main.async { self?.session = nil }
                if let back = back {
                    call.resolve(["url": back.absoluteString])
                } else if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin {
                    call.reject("cancelled", "cancelled")
                } else {
                    call.reject(error?.localizedDescription ?? "failed", "failed")
                }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("failed", "failed")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
