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
        if let url = options.notificationResponse?.notification.request.content.userInfo["url"] as? String,
           url.hasPrefix("/"), !url.hasPrefix("//"),
           let c = URLComponents(string: url) {
            return c
        }
        return nil
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
