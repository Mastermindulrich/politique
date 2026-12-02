import Capacitor
import UIKit
import WebKit

/// The app's web view, with POLITIQUE's own native plugins registered.
class MainViewController: CAPBridgeViewController {
    private let refresh = UIRefreshControl()
    private var refreshTimeout: DispatchWorkItem?

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(PolitiqueCallPlugin())
        let shell = PolitiqueShellPlugin()
        shell.onTheme = { [weak self] dark in self?.paint(dark: dark) }
        shell.onEndRefresh = { [weak self] in self?.endRefresh() }
        bridge?.registerPluginInstance(shell)

        guard let web = webView else { return }
        // Swipe from the left edge to go back, like any native iPhone app.
        web.allowsBackForwardNavigationGestures = true
        // No Safari-style link preview popups on long press.
        web.allowsLinkPreview = false
        web.isOpaque = false
        paint(dark: traitCollection.userInterfaceStyle == .dark)
        // Pull down at the top of a page to refresh it, native spinner included. The page decides what
        // to reload and says when it is done (window.__politiquePull, then PolitiqueShell.endRefresh).
        refresh.addTarget(self, action: #selector(pulled), for: .valueChanged)
        web.scrollView.refreshControl = refresh
    }

    /// The site's own background (white, or near-black in dark mode) behind the bounce and before the
    /// first paint. The page sends its resolved theme, which can differ from the phone's setting.
    private func paint(dark: Bool) {
        let color = dark ? UIColor(red: 14.0 / 255.0, green: 15.0 / 255.0, blue: 17.0 / 255.0, alpha: 1.0) : UIColor.white
        view.backgroundColor = color
        webView?.backgroundColor = color
        webView?.scrollView.backgroundColor = color
        refresh.tintColor = dark ? UIColor(white: 0.62, alpha: 1.0) : UIColor(white: 0.42, alpha: 1.0)
    }

    @objc private func pulled() {
        webView?.evaluateJavaScript("typeof window.__politiquePull === 'function' ? window.__politiquePull() : false") { [weak self] result, _ in
            guard let self = self else { return }
            let handled = (result as? Bool) ?? false
            // The page ends the spinner once its data is fresh; never leave it spinning for long.
            let timeout = DispatchWorkItem { [weak self] in self?.endRefresh() }
            self.refreshTimeout?.cancel()
            self.refreshTimeout = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + (handled ? 6.0 : 0.3), execute: timeout)
        }
    }

    private func endRefresh() {
        refreshTimeout?.cancel()
        refreshTimeout = nil
        if refresh.isRefreshing { refresh.endRefreshing() }
    }
}
