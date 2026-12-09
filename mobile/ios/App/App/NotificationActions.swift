import Capacitor
import UIKit
import UserNotifications

/// "Répondre" and "Marquer comme lu" on a message notification, the way Messages and WhatsApp offer
/// them: pulling the banner down (or a long press in Notification Centre) shows them, and both work
/// with the app closed. The site sends message pushes with the "message" category
/// (lib/native-push.ts); this registers what that category shows.
///
/// The answer goes straight to the site with the app's device token (POST /api/app/reply or
/// /api/app/read, lib/app-messages.ts), without opening the app or its web view. If it cannot be
/// sent, a notification says so and keeps the text, with "Répondre" again on it.
///
/// It is the notification centre's delegate from launch: iOS hands it a reply even when the app was
/// closed and is woken in the background, before any web view exists. Everything else (a tap, a
/// banner while the app is open) goes on to Capacitor's router once the web view's bridge has
/// loaded (MainViewController.capacitorDidLoad calls adopt), as it did before. A tap that came
/// first, the one that launched the app, waits for it.
final class NotificationActions: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationActions()

    static let category = "message"
    static let replyAction = "reply"
    static let readAction = "read"

    private var router: NotificationRouter?
    private var waiting: [(UNNotificationResponse, () -> Void)] = []

    /// From application(_:didFinishLaunchingWithOptions:): iOS wants the delegate set by then.
    func install() {
        let center = UNUserNotificationCenter.current()
        center.setNotificationCategories([Self.messageCategory()])
        center.delegate = self
    }

    /// The web view's bridge has loaded: Capacitor made its router the delegate; this takes the
    /// place back and passes the rest on to it, starting with a tap that was waiting.
    func adopt(_ router: NotificationRouter) {
        self.router = router
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        // The titles follow the member's language, known once the app has been opened signed in.
        center.setNotificationCategories([Self.messageCategory()])
        let list = waiting
        waiting = []
        for (response, done) in list { pass(response, done) }
    }

    private static func messageCategory() -> UNNotificationCategory {
        let french = PolitiqueShared.french
        // Replying needs the phone unlocked: nobody answers for the member from their lock screen.
        let reply = UNTextInputNotificationAction(
            identifier: replyAction,
            title: french ? "Répondre" : "Reply",
            options: [.authenticationRequired],
            textInputButtonTitle: french ? "Envoyer" : "Send",
            textInputPlaceholder: french ? "Message" : "Message"
        )
        let read = UNNotificationAction(
            identifier: readAction,
            title: french ? "Marquer comme lu" : "Mark as read",
            options: []
        )
        return UNNotificationCategory(
            identifier: category,
            actions: [reply, read],
            intentIdentifiers: [],
            hiddenPreviewsBodyPlaceholder: french ? "%u messages" : "%u messages",
            options: []
        )
    }

    // MARK: - UNUserNotificationCenterDelegate

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // "Not sent" from this file: shown even with the app open.
        if notification.request.content.userInfo["politiqueLocal"] as? Bool == true {
            completionHandler([.banner, .list, .sound])
            return
        }
        if let router = router {
            router.userNotificationCenter(center, willPresent: notification, withCompletionHandler: completionHandler)
        } else {
            completionHandler([])
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let content = response.notification.request.content
        switch response.actionIdentifier {
        case Self.replyAction:
            let text = (response as? UNTextInputNotificationResponse)?.userText ?? ""
            send(reply: text, content: content, done: completionHandler)
        case Self.readAction:
            markRead(content: content, done: completionHandler)
        default:
            if router == nil {
                waiting.append((response, completionHandler))
            } else {
                pass(response, completionHandler)
            }
        }
    }

    /// A tap, or a dismissal: Capacitor's push handler tells the page (lib/native.ts opens the
    /// notification's page). A "not sent" notice is local, which Capacitor's router would hand to a
    /// local-notifications plugin the app does not have, so it goes to the push handler as well.
    private func pass(_ response: UNNotificationResponse, _ done: @escaping () -> Void) {
        guard let router = router else { done(); return }
        if response.notification.request.content.userInfo["politiqueLocal"] as? Bool == true {
            router.pushNotificationHandler?.didReceive(response: response)
            done()
            return
        }
        router.userNotificationCenter(.current(), didReceive: response, withCompletionHandler: done)
    }

    // MARK: - Actions

    /// "/messages/<id>" → the conversation's id.
    private static func conversation(_ content: UNNotificationContent) -> String? {
        guard let url = content.userInfo["url"] as? String else { return nil }
        let parts = url.split(separator: "/")
        guard parts.count >= 2, parts[0] == "messages", parts[1].count == 36 else { return nil }
        return String(parts[1])
    }

    private func send(reply raw: String, content: UNNotificationContent, done: @escaping () -> Void) {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { done(); return }
        guard let cid = Self.conversation(content) else { done(); return }
        post("/api/app/reply", ["conversation": cid, "text": text], content: content) { [weak self] result in
            switch result {
            case .ok(let badge):
                self?.clear(thread: content.threadIdentifier, badge: badge, done: done)
            case .failed(let reason):
                self?.notSent(text: text, reason: reason, content: content, done: done)
            }
        }
    }

    private func markRead(content: UNNotificationContent, done: @escaping () -> Void) {
        guard let cid = Self.conversation(content) else { done(); return }
        // The notification goes at once, as the person asked; the site follows.
        clear(thread: content.threadIdentifier, badge: nil) {}
        post("/api/app/read", ["conversation": cid], content: content) { [weak self] result in
            if case .ok(let badge) = result, let badge = badge {
                self?.setBadge(badge)
            }
            done()
        }
    }

    private enum Result {
        case ok(badge: Int?)
        /// "signed_out", "blocked", "not_member", "admins_only", "rate", or "network".
        case failed(String)
    }

    private func post(_ path: String, _ body: [String: String], content: UNNotificationContent, then: @escaping (Result) -> Void) {
        guard var req = PolitiqueShared.request(path, method: "POST") else {
            then(.failed("signed_out"))
            return
        }
        req.timeoutInterval = 20
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        // The app may have been woken in the background only for this: ask iOS for the time it needs.
        var task: UIBackgroundTaskIdentifier = .invalid
        let finish: (Result) -> Void = { result in
            DispatchQueue.main.async {
                then(result)
                if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
            }
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "politique-notification-action") {
            if task != .invalid { UIApplication.shared.endBackgroundTask(task); task = .invalid }
        }
        URLSession.shared.dataTask(with: req) { data, res, _ in
            guard let http = res as? HTTPURLResponse else { finish(.failed("network")); return }
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
            if http.statusCode == 200 {
                finish(.ok(badge: json?["badge"] as? Int))
            } else {
                finish(.failed(json?["error"] as? String ?? (http.statusCode == 401 ? "signed_out" : "error")))
            }
        }.resume()
    }

    /// The conversation's notifications go: what they said has been answered or read.
    private func clear(thread: String, badge: Int?, done: @escaping () -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { list in
            let ids = list.filter { !thread.isEmpty && $0.request.content.threadIdentifier == thread }.map(\.request.identifier)
            if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
            DispatchQueue.main.async {
                if let badge = badge { self.setBadge(badge) }
                done()
            }
        }
    }

    private func setBadge(_ count: Int) {
        let center = UNUserNotificationCenter.current()
        if #available(iOS 16.0, *) {
            center.setBadgeCount(max(0, count)) { _ in }
        } else {
            UIApplication.shared.applicationIconBadgeNumber = max(0, count)
        }
    }

    /// The reply did not leave: say so, keep what was written, and offer "Répondre" again. A tap
    /// opens the conversation.
    private func notSent(text: String, reason: String, content: UNNotificationContent, done: @escaping () -> Void) {
        let french = PolitiqueShared.french
        let why: String
        switch reason {
        case "signed_out": why = french ? "Ouvrez POLITIQUE pour vous reconnecter." : "Open POLITIQUE to sign in again."
        case "blocked", "not_member", "admins_only", "suspended", "messages_off":
            why = french ? "Vous ne pouvez pas écrire dans cette conversation." : "You can't write in this conversation."
        case "rate": why = french ? "Trop de messages d'un coup. Réessayez dans un instant." : "Too many messages at once. Try again in a moment."
        default: why = french ? "Pas de connexion. Touchez pour réessayer." : "No connection. Tap to try again."
        }
        let notice = UNMutableNotificationContent()
        notice.title = french ? "Message non envoyé" : "Message not sent"
        notice.body = "« \(text.prefix(200)) »\n\(why)"
        notice.sound = .default
        notice.threadIdentifier = content.threadIdentifier
        notice.categoryIdentifier = Self.category
        var info: [AnyHashable: Any] = ["politiqueLocal": true, "type": "message"]
        if let url = content.userInfo["url"] { info["url"] = url }
        notice.userInfo = info
        let request = UNNotificationRequest(identifier: "not-sent-\(UUID().uuidString)", content: notice, trigger: nil)
        UNUserNotificationCenter.current().add(request) { _ in DispatchQueue.main.async { done() } }
    }
}
