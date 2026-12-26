import UIKit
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
        again.forEach { send($0) }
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
                // The live ended before this card could give its token: it closes here, at once.
                send(["live": activity.attributes.liveId, "token": hex(data)]) { Task { await close(activity) } }
            }
        }
    }

    /// A card whose live could not say goodbye (more than 4 hours old) is closed here too.
    @available(iOS 17.2, *)
    private static func tidy() async {
        for activity in Activity<PolitiqueLiveAttributes>.activities
        where Date().timeIntervalSince(activity.attributes.startDate) > 4 * 3600 {
            await close(activity)
        }
    }

    @available(iOS 17.2, *)
    private static func close(_ activity: Activity<PolitiqueLiveAttributes>) async {
        let over = PolitiqueLiveAttributes.ContentState(viewers: activity.content.state.viewers, ended: true)
        await activity.end(ActivityContent(state: over, staleDate: nil), dismissalPolicy: .immediate)
    }
    #endif

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    /// `over`: the site says that live has already ended.
    private static func send(_ body: [String: String], over: (() -> Void)? = nil) {
        guard var r = PolitiqueShared.request("/api/app/live-activity", method: "POST") else {
            lock.lock()
            if !pending.contains(body) { pending.append(body) }
            if pending.count > 20 { pending.removeFirst() }
            lock.unlock()
            return
        }
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        // iOS wakes the app for a few seconds when a card starts: without asking for the time to
        // finish, the token stayed on the phone until the member next opened the app.
        let time = BackgroundTime("politique-live-card")
        URLSession.shared.dataTask(with: r) { data, response, _ in
            defer { time.end() }
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            // Signed out or the network failed: try again when the app next gets its device token.
            if code == 401 || code == 0 || code >= 500 {
                lock.lock()
                if !pending.contains(body) { pending.append(body) }
                lock.unlock()
            }
            if code == 200, let over, let data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any], json["over"] as? Bool == true { over() }
        }.resume()
    }
}

/// A little more time from iOS to finish something started in the background.
private final class BackgroundTime {
    private var id: UIBackgroundTaskIdentifier = .invalid
    private var finished = false

    init(_ name: String) {
        DispatchQueue.main.async {
            guard !self.finished else { return }
            self.id = UIApplication.shared.beginBackgroundTask(withName: name) { self.stop() }
        }
    }

    func end() { DispatchQueue.main.async { self.stop() } }

    @MainActor private func stop() {
        finished = true
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}
