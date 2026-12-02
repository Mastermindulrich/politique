import Capacitor
import UIKit
import WebKit

/// The app's web view, with POLITIQUE's own native plugin registered.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(PolitiqueCallPlugin())
        guard let web = webView else { return }
        // Swipe from the left edge to go back, like any native iPhone app.
        web.allowsBackForwardNavigationGestures = true
        // No Safari-style link preview popups on long press.
        web.allowsLinkPreview = false
        // Before the first paint and behind the bounce, show the site's own background
        // (white in light mode, near-black in dark mode) instead of a fixed colour.
        let paper = UIColor { $0.userInterfaceStyle == .dark
            ? UIColor(red: 0x0e / 255, green: 0x0f / 255, blue: 0x11 / 255, alpha: 1)
            : .white }
        web.isOpaque = false
        web.backgroundColor = paper
        web.scrollView.backgroundColor = paper
        view.backgroundColor = paper
    }
}
