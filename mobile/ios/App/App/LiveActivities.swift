import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

/// "X est en direct" on the Lock Screen and in the Dynamic Island (Shared/PolitiqueLive.swift,
/// drawn by PolitiqueWidgets/LiveActivity.swift). The server starts each card by push, so this
/// only hands iOS's tokens to the site (/api/app/live-activity):
///   - the push-to-start token (iOS 17.2+): the site may start cards on this iPhone,
///   - each card's own token: the site updates the watching count and ends it with the live.
/// Nothing is shown unless a followed account goes live; the member can turn cards off in
/// Settings > POLITIQUE > Live Activities.
enum LiveActivities {
    private static var started = false
    private static var watched = Set<String>()
    private static let lock = NSLock()
    /// The last tokens, sent again once the device token exists (first launch, new sign-in).
    private static var pending: [[String: String]] = []

    static func start() {
        #if canImport(ActivityKit)
        guard #available(iOS 17.2, *) else { return }
        lock.lock()
        if started { lock.unlock(); return }
        started = true
        lock.unlock()
        Task {
            for await data in Activity<PolitiqueLiveAttributes>.pushToStartTokenUpdates {
                send(["start": hex(data)])
            }
        }
        Task {
            for await activity in Activity<PolitiqueLiveAttributes>.activityUpdates {
                observe(activity)
            }
        }
        for activity in Activity<PolitiqueLiveAttributes>.activities { observe(activity) }
        Task { await tidy() }
        #endif
    }

    /// The device token just arrived or changed: tokens that could not be sent before go now.
    static func resend() {
        lock.lock()
        let again = pending
        pending = []
        lock.unlock()
        again.forEach(send)
    }

    #if canImport(ActivityKit)
    @available(iOS 17.2, *)
    private static func observe(_ activity: Activity<PolitiqueLiveAttributes>) {
        lock.lock()
        let fresh = watched.insert(activity.id).inserted
        lock.unlock()
        guard fresh else { return }
        Task {
            for await data in activity.pushTokenUpdates {
                send(["live": activity.attributes.liveId, "token": hex(data)])
            }
        }
    }

    /// A card whose live could not say goodbye (more than 4 hours old) is closed here too.
    @available(iOS 17.2, *)
    private static func tidy() async {
        for activity in Activity<PolitiqueLiveAttributes>.activities
        where Date().timeIntervalSince(activity.attributes.startDate) > 4 * 3600 {
            let over = PolitiqueLiveAttributes.ContentState(viewers: activity.content.state.viewers, ended: true)
            await activity.end(ActivityContent(state: over, staleDate: nil), dismissalPolicy: .immediate)
        }
    }
    #endif

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    private static func send(_ body: [String: String]) {
        guard var r = PolitiqueShared.request("/api/app/live-activity", method: "POST") else {
            lock.lock()
            if !pending.contains(body) { pending.append(body) }
            if pending.count > 20 { pending.removeFirst() }
            lock.unlock()
            return
        }
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: r) { _, response, _ in
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            // Signed out or the network failed: try again when the app next gets its device token.
            if code == 401 || code == 0 || code >= 500 {
                lock.lock()
                if !pending.contains(body) { pending.append(body) }
                lock.unlock()
            }
        }.resume()
    }
}
