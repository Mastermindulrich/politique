import UIKit
import Capacitor
import UserNotifications

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        let main = MainViewController()
        // Opened by a politique-ci.com link or a notification tap: the web view starts on that page
        // instead of loading the feed first and jumping to it.
        main.launchLink = Self.launchLink(connectionOptions)
        // Opened by a widget tap: straight to that page (an "Appeler" tap still dials once running).
        if let url = connectionOptions.urlContexts.first?.url {
            if url.scheme == "https", let host = url.host?.lowercased(), Self.linkHosts.contains(host) {
                main.launchLink = URLComponents(url: url, resolvingAgainstBaseURL: false)
            } else if url.scheme == "tel" {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { UIApplication.shared.open(url) }
            }
        }
        // Opened from a quick action (long press on the app icon): straight to that page.
        if let item = connectionOptions.shortcutItem, let link = Self.shortcutLink(item) {
            main.launchLink = link
        }
        Self.installShortcuts()
        window?.rootViewController = main
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    private static let linkHosts: Set<String> = ["www.politique-ci.com", "politique-ci.com", "politique.prototypex.org"]

    /// The site page (path and query) the app was launched for, if any.
    static func launchLink(_ options: UIScene.ConnectionOptions) -> URLComponents? {
        if let web = options.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb })?.webpageURL,
           let host = web.host?.lowercased(), linkHosts.contains(host),
           let c = URLComponents(url: web, resolvingAgainstBaseURL: false) {
            return c
        }
        if let response = options.notificationResponse,
           response.actionIdentifier == UNNotificationDefaultActionIdentifier,
           let url = response.notification.request.content.userInfo["url"] as? String,
           url.hasPrefix("/"), !url.hasPrefix("//"),
           let c = URLComponents(string: url) {
            return c
        }
        return nil
    }

    // MARK: - Quick actions on the app icon

    private static let site = "https://www.politique-ci.com"

    /// Long press on the app icon: the four things people open the app for. Set from code so the
    /// titles follow the member's language on POLITIQUE, or the phone's before anyone signs in.
    static func installShortcuts() {
        let french = PolitiqueShared.french
        let items: [(type: String, path: String, fr: String, en: String, symbol: String)] = [
            ("publier", "/accueil?publier=1", "Publier", "New post", "square.and.pencil"),
            ("messages", "/messages", "Messages", "Messages", "bubble.left.and.bubble.right"),
            ("rechercher", "/explorer", "Rechercher", "Search", "magnifyingglass"),
            ("commune", "/ma-commune", "Ma commune", "My commune", "building.columns"),
        ]
        UIApplication.shared.shortcutItems = items.map { item in
            UIApplicationShortcutItem(
                type: "com.politiqueci.app.\(item.type)",
                localizedTitle: french ? item.fr : item.en,
                localizedSubtitle: nil,
                icon: UIApplicationShortcutIcon(systemImageName: item.symbol),
                userInfo: ["path": item.path as NSString]
            )
        }
    }

    static func shortcutLink(_ item: UIApplicationShortcutItem) -> URLComponents? {
        guard let path = item.userInfo?["path"] as? String, path.hasPrefix("/"), !path.hasPrefix("//") else { return nil }
        return URLComponents(string: site + path)
    }

    /// A quick action while the app is already running: handed to the page like a tapped
    /// politique-ci.com link (Capacitor's App plugin, "appUrlOpen" in lib/native.ts on the site).
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        guard let url = Self.shortcutLink(shortcutItem)?.url else {
            completionHandler(false)
            return
        }
        let activity = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
        activity.webpageURL = url
        SceneDelegateProxy.shared.scene(windowScene, continue: activity)
        completionHandler(true)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        var rest = Set<UIOpenURLContext>()
        for context in URLContexts {
            if !Self.openFromWidget(context.url, scene: scene) { rest.insert(context) }
        }
        if !rest.isEmpty { SceneDelegateProxy.shared.scene(scene, openURLContexts: rest) }
    }

    /// A tap in a widget: a page of the site (shown like a tapped link) or "Appeler" (tel:).
    @discardableResult
    static func openFromWidget(_ url: URL, scene: UIScene) -> Bool {
        if url.scheme == "tel" {
            UIApplication.shared.open(url)
            return true
        }
        guard url.scheme == "https", let host = url.host?.lowercased(), linkHosts.contains(host) else { return false }
        let activity = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
        activity.webpageURL = url
        SceneDelegateProxy.shared.scene(scene, continue: activity)
        return true
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
