import AVFoundation
import AVKit
import Capacitor
import Foundation
import ImageIO
import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The phone's own media tools for the site (window.Capacitor plugin "PolitiqueMedia",
/// lib/native-media.ts), so the heavy work never happens inside the web view.
///
/// - pickMedia: Apple's photo picker. Photos are downsampled straight from the file (ImageIO
///   thumbnails, never decoding the full 24-megapixel image) to the size the member chose:
///   standard (2048 px) or HD (4096 px), as WhatsApp does. Hidden data (GPS position, camera) is
///   left out. Videos are converted to MP4 (720p standard, 1080p HD), which every browser plays.
/// - readFile: hands a prepared file to the page in slices, so a 40 MB video never travels in one
///   message.
/// - saveToPhotos / share: the Photos library and the share sheet, from a link or from data.
/// - playVideo: Apple's player, full screen, with picture in picture.
/// - record*: voice notes with AVAudioRecorder (AAC), which keeps going when the screen locks and
///   does not fight with the call or the ringtone for the audio session.
@objc(PolitiqueMediaPlugin)
public class PolitiqueMediaPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate, AVPlayerViewControllerDelegate, AVAudioRecorderDelegate {
    public let identifier = "PolitiqueMediaPlugin"
    public let jsName = "PolitiqueMedia"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickMedia", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dropFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveToPhotos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "playVideo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recordStart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recordPause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recordResume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recordStop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recordCancel", returnType: CAPPluginReturnPromise),
    ]

    static let version = 1
    private static let chunk = 2 * 1024 * 1024

    /// Prepared files the page may read, by id. Only files this plugin wrote are ever readable.
    private var store: [String: URL] = [:]
    private let lock = NSLock()
    private func remember(_ id: String, _ url: URL) { lock.lock(); store[id] = url; lock.unlock() }
    private func fileURL(_ id: String) -> URL? { lock.lock(); defer { lock.unlock() }; return store[id] }
    private func forget(_ id: String) -> URL? { lock.lock(); defer { lock.unlock() }; return store.removeValue(forKey: id) }
    private func idOf(_ url: URL) -> String? { lock.lock(); defer { lock.unlock() }; return store.first(where: { $0.value == url })?.key }
    private var pickCall: CAPPluginCall?
    private var pickEdge = 2048
    private var pickHD = false

    private var recorder: AVAudioRecorder?
    private var recordURL: URL?
    private var levelTimer: Timer?
    private var samples: [Float] = []
    private var recordedBefore: TimeInterval = 0
    private var runStarted: Date?

    private var videoPlayer: AVPlayerViewController?
    private var videoInPiP = false
    private var videoWatch: Timer?

    override public func load() {
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
            self?.recordingInterrupted()
        }
    }

    /// A phone call (or Siri) took the microphone: iOS stops the recording by itself. What was said is
    /// kept, the clock stops, and the page shows the note as paused, ready to go on or be sent.
    private func recordingInterrupted() {
        guard let rec = recorder, runStarted != nil else { return }
        rec.pause()
        recordedBefore = elapsed()
        runStarted = nil
        notifyListeners("paused", data: ["seconds": recordedBefore])
    }

    /// Emptied once per launch (static lets are created once, safely, from any thread).
    private static let dir: URL = {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("politique-media", isDirectory: true)
        try? FileManager.default.removeItem(at: url)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()
    private var folder: URL { PolitiqueMediaPlugin.dir }

    private func newFile(_ ext: String) -> (String, URL) {
        let id = UUID().uuidString.lowercased()
        let url = folder.appendingPathComponent("\(id).\(ext)")
        return (id, url)
    }

    @objc func info(_ call: CAPPluginCall) {
        call.resolve(["version": PolitiqueMediaPlugin.version, "platform": "ios"])
    }

    // MARK: picking

    @objc func pickMedia(_ call: CAPPluginCall) {
        let limit = max(1, min(call.getInt("limit") ?? 1, 30))
        let videos = call.getBool("videos") ?? false
        pickHD = call.getBool("hd") ?? false
        pickEdge = pickHD ? 4096 : 2048
        DispatchQueue.main.async {
            if let previous = self.pickCall { previous.resolve(["files": []]) }
            self.pickCall = call
            var config = PHPickerConfiguration()
            config.selectionLimit = limit
            config.filter = videos ? .any(of: [.images, .videos]) : .images
            config.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            guard let vc = self.bridge?.viewController else {
                self.pickCall = nil
                call.resolve(["files": []])
                return
            }
            vc.present(picker, animated: true)
            picker.presentationController?.delegate = self
        }
    }

    /// The picker was swiped away without a choice: the page is still waiting for its answer.
    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard let call = pickCall else { return }
        pickCall = nil
        call.resolve(["files": []])
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pickCall else { return }
        pickCall = nil
        if results.isEmpty {
            call.resolve(["files": []])
            return
        }
        let edge = pickEdge, hd = pickHD
        var out = [JSObject?](repeating: nil, count: results.count)
        let outLock = NSLock()
        let put: (Int, JSObject?) -> Void = { i, item in outLock.lock(); out[i] = item; outLock.unlock() }
        let group = DispatchGroup()
        for (i, result) in results.enumerated() {
            let provider = result.itemProvider
            group.enter()
            if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
                provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { url, _ in
                    guard let url = url else { group.leave(); return }
                    // The picker's copy disappears when this block returns: keep our own.
                    let (_, copy) = self.newFile(url.pathExtension.isEmpty ? "mov" : url.pathExtension)
                    do { try FileManager.default.copyItem(at: url, to: copy) } catch { group.leave(); return }
                    self.exportVideo(copy, hd: hd) { item in
                        put(i, item)
                        try? FileManager.default.removeItem(at: copy)
                        group.leave()
                    }
                }
            } else {
                provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                    defer { group.leave() }
                    guard let url = url else { return }
                    put(i, self.downsample(url, edge: edge, name: provider.suggestedName))
                }
            }
        }
        group.notify(queue: .main) {
            let files = out.compactMap { $0 }
            call.resolve(["files": files, "failed": results.count - files.count])
        }
    }

    /// Reads the photo at no more than `edge` pixels on its longest side, turned the right way up,
    /// and writes it as a JPEG without its metadata. The full image is never decoded.
    private func downsample(_ url: URL, edge: Int, name: String?) -> JSObject? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: edge,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary) else { return nil }
        let (id, out) = newFile("jpg")
        guard let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        remember(id, out)
        let size = (try? FileManager.default.attributesOfItem(atPath: out.path)[.size] as? Int) ?? 0
        let base = (name ?? "photo").replacingOccurrences(of: "/", with: "_")
        return ["id": id, "mime": "image/jpeg", "name": "\(base).jpg", "size": size, "width": image.width, "height": image.height, "kind": "image"]
    }

    private func exportVideo(_ url: URL, hd: Bool, done: @escaping (JSObject?) -> Void) {
        let asset = AVURLAsset(url: url)
        let preset = hd ? AVAssetExportPreset1920x1080 : AVAssetExportPreset1280x720
        guard let session = AVAssetExportSession(asset: asset, presetName: preset) else { done(nil); return }
        let (id, out) = newFile("mp4")
        session.outputURL = out
        session.outputFileType = .mp4
        session.shouldOptimizeForNetworkUse = true
        // No location or camera details in what goes up.
        session.metadataItemFilter = AVMetadataItemFilter.forSharing()
        session.exportAsynchronously {
            guard session.status == .completed else { done(nil); return }
            self.remember(id, out)
            let size = (try? FileManager.default.attributesOfItem(atPath: out.path)[.size] as? Int) ?? 0
            let seconds = CMTimeGetSeconds(asset.duration)
            var w = 0, h = 0
            if let track = asset.tracks(withMediaType: .video).first {
                let s = track.naturalSize.applying(track.preferredTransform)
                w = Int(abs(s.width)); h = Int(abs(s.height))
            }
            done(["id": id, "mime": "video/mp4", "name": "video.mp4", "size": size, "width": w, "height": h, "duration": seconds.isFinite ? seconds : 0, "kind": "video"])
        }
    }

    // MARK: handing files to the page

    @objc func readFile(_ call: CAPPluginCall) {
        guard let id = call.getString("id") else { call.reject("no id"); return }
        let offset = max(0, call.getInt("offset") ?? 0)
        guard let url = fileURL(id) else { call.reject("unknown file"); return }
        DispatchQueue.global(qos: .userInitiated).async {
            guard let handle = try? FileHandle(forReadingFrom: url) else { call.reject("unreadable"); return }
            defer { try? handle.close() }
            let total = Int(handle.seekToEndOfFile())
            handle.seek(toFileOffset: UInt64(min(offset, total)))
            let data = handle.readData(ofLength: PolitiqueMediaPlugin.chunk)
            call.resolve(["data": data.base64EncodedString(), "next": offset + data.count, "total": total, "done": offset + data.count >= total])
        }
    }

    @objc func dropFile(_ call: CAPPluginCall) {
        if let id = call.getString("id"), let url = forget(id) {
            try? FileManager.default.removeItem(at: url)
        }
        call.resolve()
    }

    /// The file behind `url` or `data` (base64), on disk with a sensible extension.
    private func localCopy(_ call: CAPPluginCall, done: @escaping (URL?) -> Void) {
        let mime = call.getString("mime") ?? ""
        let ext = mime.contains("png") ? "png" : mime.contains("mp4") || mime.hasPrefix("video") ? "mp4" : mime.contains("gif") ? "gif" : "jpg"
        // The page's name is only a file name: no folders, and never ".." or a hidden file.
        let name = String((call.getString("name") ?? "").replacingOccurrences(of: "/", with: "_").drop(while: { $0 == "." }).suffix(120))
        let target = folder.appendingPathComponent(name.isEmpty || !name.contains(".") ? "\(UUID().uuidString.lowercased()).\(ext)" : name)
        try? FileManager.default.removeItem(at: target)
        if let b64 = call.getString("data"), let data = Data(base64Encoded: b64) {
            done((try? data.write(to: target)) != nil ? target : nil)
            return
        }
        guard let s = call.getString("url"), let url = URL(string: s), url.scheme == "https" else { done(nil); return }
        URLSession.shared.downloadTask(with: url) { tmp, response, _ in
            guard let tmp = tmp, (response as? HTTPURLResponse)?.statusCode ?? 500 < 400 else { done(nil); return }
            do { try FileManager.default.moveItem(at: tmp, to: target); done(target) } catch { done(nil) }
        }.resume()
    }

    @objc func saveToPhotos(_ call: CAPPluginCall) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else { call.resolve(["saved": false, "reason": "denied"]); return }
            self.localCopy(call) { url in
                guard let url = url else { call.resolve(["saved": false, "reason": "download"]); return }
                let video = (call.getString("mime") ?? "").hasPrefix("video") || url.pathExtension == "mp4"
                PHPhotoLibrary.shared().performChanges({
                    let request = PHAssetCreationRequest.forAsset()
                    request.addResource(with: video ? .video : .photo, fileURL: url, options: nil)
                }) { ok, _ in
                    try? FileManager.default.removeItem(at: url)
                    call.resolve(["saved": ok])
                }
            }
        }
    }

    @objc func share(_ call: CAPPluginCall) {
        let text = call.getString("text")
        let link = call.getString("link").flatMap { URL(string: $0) }
        let present: ([Any]) -> Void = { items in
            DispatchQueue.main.async {
                guard let vc = self.bridge?.viewController, !items.isEmpty else { call.resolve(["shared": false]); return }
                let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = vc.view
                sheet.popoverPresentationController?.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 80, width: 1, height: 1)
                sheet.completionWithItemsHandler = { _, completed, _, _ in call.resolve(["shared": completed]) }
                vc.present(sheet, animated: true)
            }
        }
        if call.getString("url") != nil || call.getString("data") != nil {
            localCopy(call) { url in present([url as Any?, text as Any?].compactMap { $0 }) }
        } else {
            present([text as Any?, link as Any?].compactMap { $0 })
        }
    }

    @objc func playVideo(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), url.scheme == "https" else { call.reject("bad url"); return }
        let start = call.getDouble("time") ?? 0
        DispatchQueue.main.async {
            self.closeVideo()
            if !NativeCallEngine.shared.active && !NativeLive.shared.open {
                try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
                try? AVAudioSession.sharedInstance().setActive(true)
            }
            let player = AVPlayer(url: url)
            if start > 0 { player.seek(to: CMTime(seconds: start, preferredTimescale: 600)) }
            let vc = AVPlayerViewController()
            vc.player = player
            vc.allowsPictureInPicturePlayback = true
            vc.canStartPictureInPictureAutomaticallyFromInline = true
            vc.modalPresentationStyle = .fullScreen
            vc.delegate = self
            self.videoPlayer = vc
            self.bridge?.viewController?.present(vc, animated: true) {
                player.play()
                // Apple's player does not say when it is closed: once it is neither on screen nor in a
                // floating window, the sound goes back to the music or podcast it interrupted.
                self.videoWatch = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                    guard let self = self, let open = self.videoPlayer else { return }
                    if open.presentingViewController == nil && !self.videoInPiP { self.closeVideo() }
                }
            }
            call.resolve()
        }
    }

    private func closeVideo() {
        videoWatch?.invalidate()
        videoWatch = nil
        guard let vc = videoPlayer else { return }
        videoPlayer = nil
        videoInPiP = false
        vc.player?.pause()
        vc.player = nil
        releaseAudio()
    }

    /// Gives the phone's sound back, unless a call, a live or a recording is using it.
    private func releaseAudio() {
        guard !NativeCallEngine.shared.active, !NativeLive.shared.open, recorder == nil else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    public func playerViewControllerWillStartPictureInPicture(_ playerViewController: AVPlayerViewController) { videoInPiP = true }
    public func playerViewController(_ playerViewController: AVPlayerViewController, failedToStartPictureInPictureWithError error: Error) { videoInPiP = false }
    public func playerViewControllerDidStopPictureInPicture(_ playerViewController: AVPlayerViewController) { videoInPiP = false }

    /// Back from the floating window to the full screen player.
    public func playerViewController(_ playerViewController: AVPlayerViewController, restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
        guard playerViewController.presentingViewController == nil, let vc = bridge?.viewController else { completionHandler(true); return }
        vc.present(playerViewController, animated: true) { completionHandler(true) }
    }

    // MARK: voice notes

    @objc func recordStart(_ call: CAPPluginCall) {
        AVAudioSession.sharedInstance().requestRecordPermission { granted in
            DispatchQueue.main.async {
                guard granted else { call.reject("denied"); return }
                self.stopRecorder(keep: false)
                let session = AVAudioSession.sharedInstance()
                // During a call the call owns the session: record within it, never reset it.
                if !NativeCallEngine.shared.active && !NativeLive.shared.open {
                    try? session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
                    try? session.setActive(true)
                }
                let (id, url) = self.newFile("m4a")
                let settings: [String: Any] = [
                    AVFormatIDKey: kAudioFormatMPEG4AAC,
                    AVSampleRateKey: 44100,
                    AVNumberOfChannelsKey: 1,
                    AVEncoderBitRateKey: 64000,
                    AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
                ]
                guard let rec = try? AVAudioRecorder(url: url, settings: settings) else { call.reject("unsupported"); return }
                rec.delegate = self
                rec.isMeteringEnabled = true
                guard rec.record() else { call.reject("unsupported"); return }
                self.recorder = rec
                self.recordURL = url
                self.remember(id, url)
                self.samples = []
                self.recordedBefore = 0
                self.runStarted = Date()
                self.levelTimer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in self?.level() }
                call.resolve(["id": id])
            }
        }
    }

    private func level() {
        guard let rec = recorder, rec.isRecording else { return }
        rec.updateMeters()
        let db = rec.averagePower(forChannel: 0)
        let peak = rec.peakPower(forChannel: 0)
        let rms = pow(10, db / 20)
        let p = pow(10, peak / 20)
        samples.append(rms)
        let loud = min(1, pow(rms * 0.6 + p * 0.4, 0.6) * 1.6)
        notifyListeners("level", data: ["value": loud, "seconds": elapsed()])
        if elapsed() >= 300 { finishRecording(call: nil) }
    }

    private func elapsed() -> TimeInterval {
        recordedBefore + (runStarted.map { Date().timeIntervalSince($0) } ?? 0)
    }

    @objc func recordPause(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let rec = self.recorder, rec.isRecording {
                rec.pause()
                self.recordedBefore = self.elapsed()
                self.runStarted = nil
            }
            call.resolve(["seconds": self.elapsed()])
        }
    }

    @objc func recordResume(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let rec = self.recorder, !rec.isRecording {
                // After a phone call the session was taken away: open it again first.
                if !NativeCallEngine.shared.active && !NativeLive.shared.open { try? AVAudioSession.sharedInstance().setActive(true) }
                if rec.record() { self.runStarted = Date() }
            }
            call.resolve(["recording": self.runStarted != nil])
        }
    }

    @objc func recordStop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.finishRecording(call: call) }
    }

    @objc func recordCancel(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.stopRecorder(keep: false)
            call.resolve()
        }
    }

    /// Stops and answers the page; with no call (the 5-minute limit) the page gets a "limit" event.
    private func finishRecording(call: CAPPluginCall?) {
        guard recorder != nil, let url = recordURL else { call?.resolve([:]); return }
        let duration = elapsed()
        let id = idOf(url) ?? ""
        let peaks = bars(samples)
        stopRecorder(keep: true)
        let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
        let note: JSObject = ["id": id, "mime": "audio/mp4", "duration": duration, "peaks": peaks, "size": size]
        if let call = call { call.resolve(note) } else { notifyListeners("limit", data: note) }
    }

    private func stopRecorder(keep: Bool) {
        levelTimer?.invalidate()
        levelTimer = nil
        recorder?.stop()
        if !keep, let url = recordURL {
            try? FileManager.default.removeItem(at: url)
            if let id = idOf(url) { _ = forget(id) }
        }
        recorder = nil
        recordURL = nil
        runStarted = nil
        if !NativeCallEngine.shared.active && !NativeLive.shared.open {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    /// Same 48 bars, scaled 8-100, as lib/voice-recorder.ts draws.
    private func bars(_ s: [Float], n: Int = 48) -> [Int] {
        guard !s.isEmpty else { return Array(repeating: 8, count: n) }
        var out: [Float] = []
        for i in 0..<n {
            let a = (i * s.count) / n
            let b = max(a + 1, ((i + 1) * s.count) / n)
            out.append(s[a..<min(b, s.count)].max() ?? 0)
        }
        let top = max(out.max() ?? 0.01, 0.01)
        return out.map { max(8, min(100, Int(($0 / top * 100).rounded()))) }
    }

    public func audioRecorderEncodeErrorDidOccur(_ recorder: AVAudioRecorder, error: Error?) {
        DispatchQueue.main.async { self.finishRecording(call: nil) }
    }
}
