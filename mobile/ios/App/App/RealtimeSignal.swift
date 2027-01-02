import Foundation
import Network

/// The call's signalling channel, held by the app itself so it outlives the web page.
///
/// Same channel and messages as the page's engine (lib/call-session.ts): Supabase Realtime
/// broadcast, event "sig", on the public channel `call-<callId>`, payload `{k, f, t, u, d}`.
/// A browser on the web engine and an app on this engine talk to each other unchanged.
///
/// Supabase Realtime speaks the Phoenix channel protocol over a websocket (JSON, vsn 1.0.0):
///   join      {topic:"realtime:call-<id>", event:"phx_join", payload:{config:...}, ref}
///   heartbeat {topic:"phoenix", event:"heartbeat", payload:{}, ref}  every 25 s
///   send      {topic, event:"broadcast", payload:{type:"broadcast", event:"sig", payload:{...}}, ref}
/// The socket reconnects by itself (1, 2, 4, 8 s, then every 10 s) and joins again, as the
/// JavaScript client does: a tunnel or a Wi-Fi to 4G switch never ends the call on its own.
/// Three things tell it that a socket is dead before iOS does: a join without an answer for 10 s, a
/// heartbeat without an answer (URLSession sends no pings by itself, so a half-open socket would
/// look fine for minutes), and the phone moving to another network, which reconnects at once.
/// Android twin: RealtimeSignal.java.
final class RealtimeSignal: NSObject, URLSessionWebSocketDelegate {
    private let url: URL
    private let topic: String
    /// Broadcast event name: "sig" for 1:1 calls, "g" for group calls (lib/group-call.ts).
    private let event: String
    private let anonKey: String
    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var ref = 0
    private var joinRef: String?
    private var joined = false
    private var closed = false
    /// The call is over here: only the goodbye still has to leave (leave()).
    private var leaving = false
    /// How long a goodbye may look for a way out; the other phone gives up by itself after 25 s.
    static let goodbyeTime: TimeInterval = 20
    /// Time for a message handed to an open socket to leave before the socket closes.
    static let flushTime: TimeInterval = 0.5
    private var heartbeat: Timer?
    private var retries = 0
    static let joinTimeout: TimeInterval = 10
    private var joinTimer: Timer?
    /// The next connect after a drop; one at a time, so a new network can bring it forward.
    private var reconnectTimer: Timer?
    /// The heartbeat still waiting for its answer when the next one is due: the socket is dead.
    private var pendingBeat: String?
    private var monitor: NWPathMonitor?
    /// What the phone is connected through ("wifi:en0"...); nil until iOS says so the first time.
    private var network: String?
    /// Messages sent while (re)connecting go out as soon as the channel is joined again.
    private var queue: [[String: Any]] = []

    var onMessage: (([String: Any]) -> Void)?
    var onJoined: (() -> Void)?
    var onState: ((String) -> Void)?

    init?(realtimeURL: String, anonKey: String, channel: String, event: String = "sig") {
        // https://<ref>.supabase.co -> wss://<ref>.supabase.co/realtime/v1/websocket?apikey=...&vsn=1.0.0
        guard var c = URLComponents(string: realtimeURL) else { return nil }
        c.scheme = c.scheme == "http" ? "ws" : "wss"
        c.path = "/realtime/v1/websocket"
        c.queryItems = [URLQueryItem(name: "apikey", value: anonKey), URLQueryItem(name: "vsn", value: "1.0.0")]
        guard let u = c.url else { return nil }
        url = u
        topic = "realtime:\(channel)"
        self.event = event
        self.anonKey = anonKey
        super.init()
    }

    func connect() {
        dispatchPrecondition(condition: .onQueue(.main))
        guard !closed else { return }
        watchNetwork()
        reconnectTimer?.invalidate()
        reconnectTimer = nil
        let s = URLSession(configuration: .default, delegate: self, delegateQueue: .main)
        session = s
        let t = s.webSocketTask(with: url)
        task = t
        joined = false
        t.resume()
        receive(t)
        join()
    }

    /// The call ended here: `goodbye` ("hangup" or "bye") is the last word, then the channel closes.
    /// While the channel is not joined (weak 3G, Wi-Fi to mobile data) closing it threw the goodbye
    /// away and the other phone stayed on "Reconnecting" for up to 25 s: it keeps trying for 20 s,
    /// silently. Android twin: RealtimeSignal.leave().
    func leave(_ goodbye: [String: Any]) {
        guard !closed, !leaving else { return }
        leaving = true
        queue.removeAll()
        send(goodbye)
        // `self` is held on purpose: nobody else keeps this channel once the call is over.
        DispatchQueue.main.asyncAfter(deadline: .now() + (joined ? RealtimeSignal.flushTime : RealtimeSignal.goodbyeTime)) { self.close() }
    }

    func close() {
        guard !closed else { return }
        closed = true
        stopTimers()
        monitor?.cancel()
        monitor = nil
        if joined { push(["topic": topic, "event": "phx_leave", "payload": [String: Any]()]) }
        let t = task
        task = nil
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            t?.cancel(with: .goingAway, reason: nil)
        }
        session?.finishTasksAndInvalidate()
        session = nil
    }

    /// Sends one signalling message (`{k, f, t?, u, d?}`) to the other phone.
    func send(_ sig: [String: Any]) {
        let msg: [String: Any] = [
            "topic": topic,
            "event": "broadcast",
            "payload": ["type": "broadcast", "event": event, "payload": sig],
        ]
        if joined { push(msg) } else { queue.append(msg); if queue.count > 200 { queue.removeFirst() } }
    }

    // MARK: protocol

    private func nextRef() -> String {
        ref += 1
        return String(ref)
    }

    private func join() {
        let r = nextRef()
        joinRef = r
        let config: [String: Any] = [
            "broadcast": ["self": false, "ack": false],
            "presence": ["key": ""],
            "postgres_changes": [Any](),
            "private": false,
        ]
        var payload: [String: Any] = ["config": config]
        // Legacy anon keys are JWTs and go along as the token; new sb_publishable_ keys are not
        // tokens at all (the apikey in the address is enough for a public channel).
        if anonKey.hasPrefix("eyJ") { payload["access_token"] = anonKey }
        push(["topic": topic, "event": "phx_join", "payload": payload, "ref": r, "join_ref": r])
        pendingBeat = nil
        heartbeat?.invalidate()
        heartbeat = Timer.scheduledTimer(withTimeInterval: 25, repeats: true) { [weak self] _ in self?.beat() }
        joinTimer?.invalidate()
        joinTimer = Timer.scheduledTimer(withTimeInterval: RealtimeSignal.joinTimeout, repeats: false) { [weak self] _ in
            guard let self = self, !self.closed, !self.joined else { return }
            self.onState?("join-timeout")
            self.dropped()
        }
    }

    private func beat() {
        guard !closed, task != nil else { return }
        // The last heartbeat got no answer: the connection is gone even if iOS has not noticed.
        if pendingBeat != nil {
            onState?("heartbeat-timeout")
            dropped()
            return
        }
        let r = nextRef()
        pendingBeat = r
        push(["topic": "phoenix", "event": "heartbeat", "payload": [String: Any](), "ref": r])
    }

    private func stopTimers() {
        heartbeat?.invalidate()
        heartbeat = nil
        joinTimer?.invalidate()
        joinTimer = nil
        reconnectTimer?.invalidate()
        reconnectTimer = nil
        pendingBeat = nil
    }

    /// Follows the phone from Wi-Fi to mobile data and back. A socket stays tied to the network it was
    /// opened on, so a new network replaces it at once instead of waiting for it to time out.
    private func watchNetwork() {
        guard monitor == nil else { return }
        let m = NWPathMonitor()
        monitor = m
        m.pathUpdateHandler = { [weak self] path in
            guard path.status == .satisfied, let first = path.availableInterfaces.first else {
                // Nothing right now (tunnel, lift): even the same network coming back is a new one.
                if self?.network != nil { self?.network = "none" }
                return
            }
            self?.networkChanged("\(first.type):\(first.name)")
        }
        m.start(queue: .main)
    }

    private func networkChanged(_ now: String) {
        guard !closed else { return }
        let before = network
        network = now
        // The first answer is the network we started on.
        guard let was = before, was != now else { return }
        retries = 0
        dropped(at: 0)
    }

    private func push(_ msg: [String: Any]) {
        var m = msg
        if m["ref"] == nil { m["ref"] = nextRef() }
        if m["join_ref"] == nil, let j = joinRef, (m["topic"] as? String) == topic { m["join_ref"] = j }
        guard let data = try? JSONSerialization.data(withJSONObject: m), let text = String(data: data, encoding: .utf8) else { return }
        task?.send(.string(text)) { _ in }
    }

    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            guard let self = self, t === self.task else { return }
            switch result {
            case .failure:
                self.dropped()
            case .success(let message):
                var text: String?
                switch message {
                case .string(let s): text = s
                case .data(let d): text = String(data: d, encoding: .utf8)
                @unknown default: break
                }
                if let text = text, let data = text.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    self.handle(obj)
                }
                self.receive(t)
            }
        }
    }

    private func handle(_ m: [String: Any]) {
        // The frame's outer event ("phx_reply", "broadcast"...) is not the channel's own event
        // (self.event, "sig" or "g"), which a broadcast carries inside its payload.
        let frameEvent = m["event"] as? String
        if frameEvent == "phx_reply", let beat = pendingBeat, (m["ref"] as? String) == beat {
            pendingBeat = nil
            return
        }
        if frameEvent == "phx_reply", (m["ref"] as? String) == joinRef {
            let status = (m["payload"] as? [String: Any])?["status"] as? String
            joinTimer?.invalidate()
            joinTimer = nil
            if status == "ok" {
                joined = true
                retries = 0
                onState?("joined")
                let pending = queue
                queue.removeAll()
                pending.forEach { push($0) }
                if leaving {
                    DispatchQueue.main.asyncAfter(deadline: .now() + RealtimeSignal.flushTime) { self.close() }
                } else {
                    onJoined?()
                }
            } else {
                onState?("join-error")
                dropped()
            }
            return
        }
        if frameEvent == "phx_error" || frameEvent == "phx_close", (m["topic"] as? String) == topic {
            dropped()
            return
        }
        guard frameEvent == "broadcast", (m["topic"] as? String) == topic,
              let p = m["payload"] as? [String: Any], (p["event"] as? String) == self.event,
              let sig = p["payload"] as? [String: Any], !leaving else { return }
        onMessage?(sig)
    }

    /// The connection is gone: a new one after `at` seconds (nil: the usual 1, 2, 4, 8, then 10 s).
    private func dropped(at: TimeInterval? = nil) {
        guard !closed else { return }
        joined = false
        stopTimers()
        task?.cancel(with: .abnormalClosure, reason: nil)
        task = nil
        // A URLSession keeps its delegate (us) until invalidated: one session per connection.
        session?.invalidateAndCancel()
        session = nil
        onState?("reconnecting")
        if at == 0 {
            connect()
            return
        }
        let delay = at ?? (retries < 4 ? pow(2.0, Double(retries)) : 10)
        retries += 1
        reconnectTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in self?.connect() }
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        if webSocketTask === task { dropped() }
    }
}
