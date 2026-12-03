import Capacitor
import UIKit
import WebKit

/// The app's web view, with POLITIQUE's own native plugins registered.
class MainViewController: CAPBridgeViewController {
    /// Set by SceneDelegate before the view loads: the page the app was opened for.
    var launchLink: URLComponents?

    /// Starts the web view on the launch link (same site, only the path and query change), so a
    /// shared link or a tapped notification opens straight on its page.
    override open func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        guard let link = launchLink, !link.path.isEmpty, link.path.hasPrefix("/"),
              let base = descriptor.serverURL, var start = URLComponents(string: base) else { return descriptor }
        start.path = link.path
        start.percentEncodedQuery = link.percentEncodedQuery
        start.fragment = nil
        if let url = start.url { descriptor.serverURL = url.absoluteString }
        return descriptor
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(PolitiqueCallPlugin())
        let shell = PolitiqueShellPlugin()
        shell.onTheme = { [weak self] dark in self?.paint(dark: dark) }
        bridge?.registerPluginInstance(shell)

        guard let web = webView else { return }
        // Swipe from the left edge to go back, like any native iPhone app.
        web.allowsBackForwardNavigationGestures = true
        // No Safari-style link preview popups on long press.
        web.allowsLinkPreview = false
        web.isOpaque = false
        paint(dark: traitCollection.userInterfaceStyle == .dark)
        // Capacitor keeps the web view from rubber-banding (scrollView.bounces = false), so the top
        // and bottom bars never detach from the screen edges. That also means a UIRefreshControl
        // could never fire here: pull-to-refresh is drawn by the page (app/components/shell/in-app.tsx).
    }

    /// The site's own background (white, or near-black in dark mode) behind the web view before the
    /// first paint. The page sends its resolved theme, which can differ from the phone's setting.
    private func paint(dark: Bool) {
        let color = dark ? UIColor(red: 14.0 / 255.0, green: 15.0 / 255.0, blue: 17.0 / 255.0, alpha: 1.0) : UIColor.white
        view.backgroundColor = color
        webView?.backgroundColor = color
        webView?.scrollView.backgroundColor = color
    }
}
