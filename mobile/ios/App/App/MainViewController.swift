import Capacitor
import UIKit
import WebKit

/// The app's web view, with POLITIQUE's own native plugin registered.
class MainViewController: CAPBridgeViewController {
    private let refresh = UIRefreshControl()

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
        // Pull down at the top of a page to refresh it, the native spinner included.
        // The page decides what to reload (window.__politiquePull in app/components/shell/in-app.tsx).
        refresh.addTarget(self, action: #selector(pulled), for: .valueChanged)
        web.scrollView.refreshControl = refresh
    }

    @objc private func pulled() {
        webView?.evaluateJavaScript("typeof window.__politiquePull === 'function' ? window.__politiquePull() : false") { [weak self] result, _ in
            let handled = (result as? Bool) ?? false
            // Give the fresh data a moment to arrive, then let the spinner go.
            DispatchQueue.main.asyncAfter(deadline: .now() + (handled ? 0.9 : 0.2)) { self?.refresh.endRefreshing() }
        }
    }
}
