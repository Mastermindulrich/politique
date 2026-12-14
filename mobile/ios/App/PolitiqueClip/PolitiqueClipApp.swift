import StoreKit
import SwiftUI
import WebKit

/// POLITIQUE's App Clip: a QR code on a poster, a town-hall flyer or a link in Messages opens the
/// page it points to (a commune, an official, a démarche, a live) in a second, without installing
/// the app. The page is the website itself, with a banner to get the full app. Under 15 MB, no
/// sign-in kept: everything personal stays in the full app.
@main
struct PolitiqueClipApp: App {
    @State private var url = ClipSite.home

    var body: some Scene {
        WindowGroup {
            ClipScreen(url: $url)
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let link = activity.webpageURL, let safe = ClipSite.allowed(link) { url = safe }
                }
        }
    }
}

enum ClipSite {
    static let host = "www.politique-ci.com"
    static let home = URL(string: "https://www.politique-ci.com/explorer")!

    /// Only pages of the site: anything else opens in Safari.
    static func allowed(_ link: URL) -> URL? {
        guard link.scheme == "https", let h = link.host?.lowercased(), h == host || h == "politique-ci.com" else { return nil }
        var c = URLComponents(url: link, resolvingAgainstBaseURL: false)
        c?.host = host
        return c?.url
    }
}

struct ClipScreen: View {
    @Binding var url: URL
    @State private var showOverlay = false

    var body: some View {
        ClipWebView(url: url)
            .ignoresSafeArea(edges: .bottom)
            // Apple's own banner offering the full app, a few seconds in.
            .appStoreOverlay(isPresented: $showOverlay) {
                SKOverlay.AppClipConfiguration(position: .bottom)
            }
            .task {
                try? await Task.sleep(nanoseconds: 3_000_000_000)
                showOverlay = true
            }
    }
}

struct ClipWebView: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        // The site knows it is in the clip: it hides what needs an account kept on the phone.
        config.applicationNameForUserAgent = "PolitiqueClip/1"
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.allowsBackForwardNavigationGestures = true
        web.load(URLRequest(url: url))
        context.coordinator.current = url
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        if context.coordinator.current != url {
            context.coordinator.current = url
            web.load(URLRequest(url: url))
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var current: URL?

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let link = action.request.url else { return decisionHandler(.cancel) }
            // The site's pages (and its pictures, frames) stay here; other sites open in Safari.
            if action.targetFrame?.isMainFrame == false || ClipSite.allowed(link) != nil || link.scheme == "about" || link.scheme == "blob" || link.scheme == "data" {
                return decisionHandler(.allow)
            }
            if link.scheme == "https" || link.scheme == "http" || link.scheme == "tel" || link.scheme == "mailto" {
                UIApplication.shared.open(link)
            }
            decisionHandler(.cancel)
        }
    }
}
