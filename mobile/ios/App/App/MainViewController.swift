import Capacitor
import UIKit
import WebKit

/// The app's web view, with POLITIQUE's own native plugins registered.
class MainViewController: CAPBridgeViewController {
    /// Set by SceneDelegate before the view loads: the page the app was opened for.
    var launchLink: URLComponents?

    /// The bundled page shown when the site cannot be reached (mobile/www/offline.html).
    private var offlinePage = "offline.html"
    /// Kept here: a web view holds its navigation delegate weakly.
    private var loadGuard: LoadGuard?
    /// Native call video under/over the page (NativeCallViews), and the theme to paint back after.
    private var callViews: NativeCallViews?
    private var dark = false
    private var videoUnder = false

    /// Starts the web view on the launch link (same site, only the path and query change), so a
    /// shared link or a tapped notification opens straight on its page.
    override open func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        // The "no connection" page is shown by LoadGuard below, not by Capacitor: Capacitor shows it
        // for every failed load, including one merely interrupted by the next (a second tap, a pull
        // to refresh during a load), and its "Try again" always went back to the feed.
        offlinePage = descriptor.errorPath ?? "offline.html"
        descriptor.errorPath = nil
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
        bridge?.registerPluginInstance(PolitiqueAuthPlugin())
        let shell = PolitiqueShellPlugin()
        shell.onTheme = { [weak self] dark in self?.paint(dark: dark) }
        bridge?.registerPluginInstance(shell)
        bridge?.registerPluginInstance(PolitiqueTabBarPlugin())
        bridge?.registerPluginInstance(PolitiqueApplePlugin())
        bridge?.registerPluginInstance(PolitiqueVaultPlugin())
        bridge?.registerPluginInstance(PolitiqueMediaPlugin())
        let rtc = PolitiqueRTCPlugin()
        bridge?.registerPluginInstance(rtc)
        // Capacitor just made its router the notification delegate: reply/read stay native, the
        // rest (taps, banners while open) goes on to it.
        if let router = bridge?.notificationRouter { NotificationActions.shared.adopt(router) }

        guard let web = webView else { return }
        if let capacitor = web.navigationDelegate as? (NSObject & WKNavigationDelegate), let bridge = bridge {
            let guardian = LoadGuard(inner: capacitor, offline: bridge.config.localURL.appendingPathComponent(offlinePage))
            loadGuard = guardian
            web.navigationDelegate = guardian
        }
        // Swipe from the left edge to go back is drawn by the page (app/components/shell/edge-back.tsx),
        // not by WebKit. WebKit's gesture skips every screen the site opened by script (all of them)
        // and shows plain white when it has no picture of the page it is going to, which left people
        // on a blank screen when swiping back from a conversation. The page only takes the gesture
        // over when it is told this build has turned WebKit's off.
        web.allowsBackForwardNavigationGestures = false
        web.configuration.userContentController.addUserScript(
            WKUserScript(source: "window.PolitiqueEdgeBack = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        // No Safari-style link preview popups on long press.
        web.allowsLinkPreview = false
        web.isOpaque = false
        paint(dark: traitCollection.userInterfaceStyle == .dark)
        // Native call video sits right under the (then transparent) page, or over it for the small
        // floating tile of a minimised call.
        let views = NativeCallViews(host: view, web: web) { [weak self] clear in
            guard let self = self else { return }
            self.videoUnder = clear
            if clear {
                self.view.backgroundColor = .black
                self.webView?.backgroundColor = .clear
                self.webView?.scrollView.backgroundColor = .clear
            } else {
                self.paint(dark: self.dark)
            }
        }
        callViews = views
        rtc.views = views
        rtc.zoom = { [weak web] in web?.pageZoom ?? 1 }
        // Larger Text (Settings > Accessibility > Display & Text Size) enlarges the whole page, as
        // in any native app: the site is sized in pixels, so the web view zooms its layout instead.
        applyTextSize()
        NotificationCenter.default.addObserver(self, selector: #selector(applyTextSize), name: UIContentSizeCategory.didChangeNotification, object: nil)
        // Capacitor keeps the web view from rubber-banding (scrollView.bounces = false), so the top
        // and bottom bars never detach from the screen edges. That also means a UIRefreshControl
        // could never fire here: pull-to-refresh is drawn by the page (app/components/shell/in-app.tsx).
        // The keyboard can be pulled down with the finger, as in Messages; the page also drops it on a
        // scroll or a tap outside the field (app/components/shell/keyboard-aware.tsx).
        web.scrollView.keyboardDismissMode = .interactive
    }

    override open func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // A Siri shortcut that opened the app from cold waited for the page (AppShortcuts.swift).
        PolitiqueRouterState.webViewReady = true
        if let url = PolitiqueRouterState.pending, let scene = view.window?.windowScene {
            PolitiqueRouterState.pending = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { SceneDelegate.openFromWidget(url, scene: scene) }
        }
    }

    @objc private func applyTextSize() {
        let zoom: CGFloat
        switch traitCollection.preferredContentSizeCategory {
        case .extraSmall: zoom = 0.88
        case .small: zoom = 0.94
        case .medium: zoom = 0.97
        case .large: zoom = 1.0
        case .extraLarge: zoom = 1.08
        case .extraExtraLarge: zoom = 1.16
        case .extraExtraExtraLarge: zoom = 1.24
        case .accessibilityMedium: zoom = 1.32
        default: zoom = traitCollection.preferredContentSizeCategory.isAccessibilityCategory ? 1.4 : 1.0
        }
        if webView?.pageZoom != zoom { webView?.pageZoom = zoom }
    }

    /// The site's own background (white, or near-black in dark mode) behind the web view before the
    /// first paint. The page sends its resolved theme, which can differ from the phone's setting.
    private func paint(dark: Bool) {
        self.dark = dark
        // A theme change during a call must not cover the call video under the page.
        if videoUnder { return }
        let color = dark ? UIColor(red: 14.0 / 255.0, green: 15.0 / 255.0, blue: 17.0 / 255.0, alpha: 1.0) : UIColor.white
        view.backgroundColor = color
        webView?.backgroundColor = color
        webView?.scrollView.backgroundColor = color
    }
}

/// Sits in front of Capacitor's navigation delegate and passes every call through to it. Only a
/// page that truly could not be reached (no network, timeout, server unreachable) brings up the
/// offline page, and that page is told where the member was going, so "Réessayer" returns there
/// instead of to the feed. A load interrupted by another one (cancelled) is not an outage.
final class LoadGuard: NSObject, WKNavigationDelegate {
    private weak var inner: (NSObject & WKNavigationDelegate)?
    private let offline: URL

    init(inner: NSObject & WKNavigationDelegate, offline: URL) {
        self.inner = inner
        self.offline = offline
        super.init()
    }

    // Everything this class does not implement goes straight to Capacitor.
    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (inner?.responds(to: aSelector) ?? false)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let inner = inner, inner.responds(to: aSelector) { return inner }
        return super.forwardingTarget(for: aSelector)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        inner?.webView?(webView, didFail: navigation, withError: error)
        showOffline(webView, error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        inner?.webView?(webView, didFailProvisionalNavigation: navigation, withError: error)
        showOffline(webView, error)
    }

    private func showOffline(_ webView: WKWebView, _ error: Error) {
        let e = error as NSError
        // WebKit's own errors (a load stopped by the page or replaced by a download) and cancelled
        // loads are not outages.
        guard e.domain == NSURLErrorDomain, e.code != NSURLErrorCancelled else { return }
        let failed = (e.userInfo[NSURLErrorFailingURLErrorKey] as? URL) ?? webView.url
        // Never loop on the bundled page itself.
        if let failed = failed, failed.scheme != "https" && failed.scheme != "http" { return }
        var page = URLComponents(url: offline, resolvingAgainstBaseURL: false)
        if let failed = failed, var back = URLComponents(url: failed, resolvingAgainstBaseURL: false) {
            back.scheme = nil
            back.host = nil
            back.port = nil
            back.fragment = nil
            let path = back.string ?? ""
            if path.hasPrefix("/") && !path.hasPrefix("//") {
                page?.queryItems = [URLQueryItem(name: "to", value: path)]
            }
        }
        webView.load(URLRequest(url: page?.url ?? offline))
    }
}
