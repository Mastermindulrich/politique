import Foundation
import UIKit
import WebRTC

/// The video effects of native calls and lives, between the camera and WebRTC. Every camera of the
/// app sends its pictures through a `link(to:)` (NativeCallEngine, NativeLive). With no effect on, a
/// picture goes straight on, untouched and at no cost. With one, EffectsRenderer draws it on this
/// class's own queue. A picture that arrives while one is being drawn is dropped, so a slow phone
/// sends fewer images rather than late ones. Android twin: VideoEffects.java.
final class VideoEffects {
    static let shared = VideoEffects()

    /// The effects stopped by themselves (main thread): the page says so.
    var onFail: (() -> Void)?

    private let queue = DispatchQueue(label: "politique.effects", qos: .userInteractive)
    /// Gets a look ready, one after the other in the order asked, while the picture keeps moving.
    private let loading = DispatchQueue(label: "politique.effects.load", qos: .userInitiated)
    // Only on `queue`.
    private var renderer: EffectsRenderer?

    private let lock = NSLock()
    // Under `lock`.
    private var look: EffectsRenderer.Look?
    private var picture: CGImage?
    private var pictureKey = ""
    private var busy = false
    private var away = false
    private var failures = 0

    // Only on the main thread.
    private var asked = 0
    private var name = ""

    private init() {
        // The graphics chip is not ours while the app is in the background.
        let nc = NotificationCenter.default
        nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil) { [weak self] _ in self?.locked { $0.away = true } }
        nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: nil) { [weak self] _ in self?.locked { $0.away = false } }
    }

    private func locked<T>(_ work: (VideoEffects) -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return work(self)
    }

    // MARK: what the page asks (main thread)

    /// Shows this look from the next picture on. `done` gets nil once everything it needs is ready
    /// (the first background or face effect takes a moment), or an error code.
    func set(_ o: [String: Any], done: @escaping (String?) -> Void) {
        dispatchPrecondition(condition: .onQueue(.main))
        asked += 1
        let mine = asked
        let k = EffectsRenderer.Look(o)
        if k.plain {
            name = ""
            locked { $0.look = nil }
            queue.async { self.renderer?.rest() }
            done(nil)
            return
        }
        let tag = o["tag"] as? String ?? ""
        let file = o["image"] as? String ?? ""
        loading.async {
            var ready = true
            if k.background == .picture, let comma = file.firstIndex(of: ",") {
                if let image = Data(base64Encoded: String(file[file.index(after: comma)...])).flatMap({ EffectsRenderer.picture($0) }) {
                    // Kept even when another look was picked meanwhile: the page sends a picture once.
                    self.locked {
                        $0.picture = image
                        $0.pictureKey = k.imageKey
                    }
                } else {
                    ready = false
                }
            }
            if ready {
                do { try EffectsRenderer.warm(k) } catch {
                    NSLog("politique effects: not ready: %@", String(describing: error))
                    ready = false
                }
            }
            self.queue.async {
                if ready, self.renderer == nil {
                    do { self.renderer = try EffectsRenderer() } catch {
                        NSLog("politique effects: no renderer: %@", String(describing: error))
                        ready = false
                    }
                }
                let fine = ready
                DispatchQueue.main.async {
                    if fine, mine == self.asked {
                        self.name = tag
                        self.locked {
                            $0.failures = 0
                            $0.look = k
                        }
                    }
                    done(fine ? nil : "failed")
                }
            }
        }
    }

    /// The call or live is over: the next one starts with the plain camera, and the memory goes back.
    func clear() {
        dispatchPrecondition(condition: .onQueue(.main))
        asked += 1
        name = ""
        locked {
            $0.look = nil
            $0.picture = nil
            $0.pictureKey = ""
            $0.failures = 0
        }
        queue.async { self.renderer = nil }
    }

    /// The page's own name for the look being shown, empty with none (main thread).
    var tag: String { locked { $0.look == nil ? "" : $0.name } }

    // MARK: pictures

    /// What a camera gives its pictures to instead of `source`. The camera only holds it weakly:
    /// whoever owns the camera keeps it.
    func link(to source: RTCVideoSource) -> RTCVideoCapturerDelegate { EffectsLink(self, source) }

    fileprivate func take(_ frame: RTCVideoFrame, _ send: @escaping (RTCVideoFrame) -> Void) {
        lock.lock()
        // Also with no look: a plain picture must not overtake the last drawn one.
        if busy { lock.unlock(); return }
        guard let k = look, let camera = frame.buffer as? RTCCVPixelBuffer else {
            lock.unlock()
            send(frame)
            return
        }
        if away {
            lock.unlock()
            // Nothing can be drawn now. Whoever hid the room does not show it because of that: the
            // others keep the last picture.
            if k.background == .none { send(frame) }
            return
        }
        busy = true
        let image = pictureKey == k.imageKey ? picture : nil
        lock.unlock()
        let hot = ProcessInfo.processInfo.thermalState.rawValue >= ProcessInfo.ThermalState.serious.rawValue
        queue.async {
            autoreleasepool {
                do {
                    guard let r = self.renderer else { throw EffectsRenderer.Failure.noGraphics }
                    let out = try r.draw(camera.pixelBuffer, turn: frame.rotation.rawValue, look: k, picture: image, now: CACurrentMediaTime(), hot: hot)
                    self.locked { $0.failures = 0 }
                    send(RTCVideoFrame(buffer: RTCCVPixelBuffer(pixelBuffer: out), rotation: ._0, timeStampNs: frame.timeStampNs))
                } catch {
                    self.failed(error)
                }
            }
            self.locked { $0.busy = false }
        }
    }

    /// Several pictures in a row could not be drawn: the plain camera goes out again, and the page is told.
    private func failed(_ error: Error) {
        let over: Bool = locked {
            // Leaving the app in the middle of a picture is no failure. The call may also be over.
            if $0.away || $0.look == nil { return false }
            $0.failures += 1
            if $0.failures < 5 { return false }
            $0.look = nil
            return true
        }
        guard over else { return }
        NSLog("politique effects: stopped: %@", String(describing: error))
        DispatchQueue.main.async { self.onFail?() }
    }
}

private final class EffectsLink: NSObject, RTCVideoCapturerDelegate {
    private let effects: VideoEffects
    private let source: RTCVideoSource

    init(_ effects: VideoEffects, _ source: RTCVideoSource) {
        self.effects = effects
        self.source = source
    }

    func capturer(_ capturer: RTCVideoCapturer, didCapture frame: RTCVideoFrame) {
        effects.take(frame) { [source] in source.capturer(capturer, didCapture: $0) }
    }
}
