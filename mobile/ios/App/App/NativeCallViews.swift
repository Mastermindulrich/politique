import AVFoundation
import AVKit
import UIKit
import WebRTC

/// Native video for native calls (NativeCallEngine). The page keeps drawing the call screen (names,
/// buttons, timer) and tells us where the pictures go; we draw them with Metal, under the web view
/// for the full-screen call (the page is transparent there) and over it for the small floating
/// tile of a minimised call (touches go through to the page). A video never goes through the web
/// view, so a page reload, a heavy photo or a WebKit crash cannot freeze or end the picture.
///
/// Picture in Picture: when the member leaves the app during a video call, the other person keeps
/// showing in a floating window (AVPictureInPictureVideoCallViewController, the API FaceTime and
/// WhatsApp use).
final class NativeCallViews: NSObject, AVPictureInPictureControllerDelegate {
    struct Slot {
        var frame: CGRect
        var radius: CGFloat
        var fill: Bool
    }

    private weak var host: UIView?
    private weak var web: UIView?
    /// Puts the web view's own background back (paint) or clears it (video under the page).
    private let clearWeb: (Bool) -> Void

    private let below = UIView()
    private let above = UIView()
    private let remote = RTCMTLVideoView()
    private let local = RTCMTLVideoView()
    private var remoteTrack: RTCVideoTrack?
    private var localTrack: RTCVideoTrack?
    private var mirrored = true
    /// The last place the page gave. A picture that arrives later (the camera opens, the other person
    /// connects, a member joins) is shown there at once: waiting for the page to speak again left the
    /// call without pictures, since the page only spoke when something moved.
    private var placed: (remote: Slot?, local: Slot?, group: [String: Slot], top: Bool, zoom: CGFloat)?

    /// Group calls: one view per member (device id).
    private var groupViews: [String: RTCMTLVideoView] = [:]
    private var groupTracks: [String: RTCVideoTrack] = [:]

    private var pip: AVPictureInPictureController?
    private var pipVC: UIViewController?
    private var pipRenderer: SampleBufferRenderer?
    /// The picture the floating window shows: the other person, or in a group the first member with video.
    private var pipTrack: RTCVideoTrack?

    init(host: UIView, web: UIView, clearWeb: @escaping (Bool) -> Void) {
        self.host = host
        self.web = web
        self.clearWeb = clearWeb
        super.init()
        for layer in [below, above] {
            layer.backgroundColor = .clear
            layer.isUserInteractionEnabled = false
            layer.frame = host.bounds
            layer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            layer.isHidden = true
        }
        host.insertSubview(below, belowSubview: web)
        host.insertSubview(above, aboveSubview: web)
        for v in [remote, local] {
            v.videoContentMode = .scaleAspectFill
            v.clipsToBounds = true
            v.isHidden = true
            v.isUserInteractionEnabled = false
        }
        local.transform = CGAffineTransform(scaleX: -1, y: 1)

        let engine = NativeCallEngine.shared
        engine.onRemoteVideo = { [weak self] track in self?.setRemote(track) }
        engine.onLocalVideo = { [weak self] track, mirrored in self?.setLocal(track, mirrored: mirrored) }
        engine.onGroupVideo = { [weak self] device, track in self?.setGroup(device, track) }
    }

    private func setRemote(_ track: RTCVideoTrack?) {
        if remoteTrack === track { return }
        remoteTrack?.remove(remote)
        remoteTrack = track
        track?.add(remote)
        if track == nil && groupTracks.isEmpty { hideAll() } else { placeAgain() }
        updatePip()
    }

    private func setGroup(_ device: String, _ track: RTCVideoTrack?) {
        let view: RTCMTLVideoView
        if let v = groupViews[device] {
            view = v
        } else {
            view = RTCMTLVideoView()
            view.videoContentMode = .scaleAspectFill
            view.clipsToBounds = true
            view.isHidden = true
            view.isUserInteractionEnabled = false
            groupViews[device] = view
        }
        if groupTracks[device] === track { return }
        groupTracks[device]?.remove(view)
        if let t = track {
            groupTracks[device] = t
            t.add(view)
        } else {
            groupTracks.removeValue(forKey: device)
            view.removeFromSuperview()
            groupViews.removeValue(forKey: device)
        }
        if remoteTrack == nil && groupTracks.isEmpty && localTrack == nil { hideAll() } else { placeAgain() }
        updatePip()
    }

    private func setLocal(_ track: RTCVideoTrack?, mirrored: Bool) {
        if localTrack !== track {
            localTrack?.remove(local)
            localTrack = track
            track?.add(local)
        }
        self.mirrored = mirrored
        local.transform = mirrored ? CGAffineTransform(scaleX: -1, y: 1) : .identity
        if track == nil { local.isHidden = true }
        placeAgain()
    }

    private func placeAgain() {
        guard let p = placed else { return }
        layout(remote: p.remote, local: p.local, group: p.group, top: p.top, zoom: p.zoom)
    }

    /// The page's call screen moved or changed: rects in CSS pixels from the top left of the web
    /// view; `zoom` is the web view's pageZoom (Larger Text), `top` true for the minimised tile.
    func layout(remote r: Slot?, local l: Slot?, group g: [String: Slot] = [:], top: Bool, zoom: CGFloat) {
        placed = (r, l, g, top, zoom)
        guard let web = web else { return }
        let parent = top ? above : below
        let origin = web.frame.origin
        func place(_ v: RTCMTLVideoView, _ slot: Slot?, _ has: Bool) {
            guard let slot = slot, has else { v.isHidden = true; return }
            if v.superview !== parent { parent.addSubview(v) }
            v.isHidden = false
            v.frame = CGRect(x: origin.x + slot.frame.minX * zoom, y: origin.y + slot.frame.minY * zoom,
                             width: slot.frame.width * zoom, height: slot.frame.height * zoom)
            v.layer.cornerRadius = slot.radius * zoom
            v.videoContentMode = slot.fill ? .scaleAspectFill : .scaleAspectFit
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        place(remote, r, remoteTrack != nil)
        for (device, view) in groupViews { place(view, g[device], groupTracks[device] != nil) }
        place(local, l, localTrack != nil)
        // The smaller picture is the one over the other: yours, or theirs after a swap.
        func area(_ s: Slot?) -> CGFloat { s.map { $0.frame.width * $0.frame.height } ?? 0 }
        let theirsOver = !remote.isHidden && !local.isHidden && area(r) < area(l)
        if theirsOver { remote.superview?.bringSubviewToFront(remote) } else { local.superview?.bringSubviewToFront(local) }
        CATransaction.commit()
        let nothing = remote.isHidden && local.isHidden && groupViews.values.allSatisfy { $0.isHidden }
        below.isHidden = top || nothing
        above.isHidden = !top || nothing
        clearWeb(!below.isHidden)
        updatePip()
    }

    func hideAll() {
        placed = nil
        remote.isHidden = true
        local.isHidden = true
        groupViews.values.forEach { $0.isHidden = true }
        below.isHidden = true
        above.isHidden = true
        clearWeb(false)
    }

    // MARK: Picture in Picture

    private func updatePip() {
        guard #available(iOS 15.0, *), AVPictureInPictureController.isPictureInPictureSupported() else { return }
        let track = remoteTrack ?? groupTracks.values.first
        let wanted = track != nil && NativeCallEngine.shared.options?.video == true
        if !wanted {
            pip?.stopPictureInPicture()
            if let r = pipRenderer { pipTrack?.remove(r) }
            pip = nil
            pipVC = nil
            pipRenderer = nil
            pipTrack = nil
            return
        }
        if pip != nil, let r = pipRenderer {
            // Same window, another picture (that member left, or the call grew).
            if pipTrack !== track {
                pipTrack?.remove(r)
                track?.add(r)
                pipTrack = track
            }
            return
        }
        let candidates: [UIView] = [remote] + Array(groupViews.values)
        guard let source = candidates.first(where: { $0.superview != nil && !$0.isHidden }) else { return }
        let vc = AVPictureInPictureVideoCallViewController()
        vc.preferredContentSize = CGSize(width: 720, height: 1280)
        let renderer = SampleBufferRenderer()
        renderer.layer.frame = vc.view.bounds
        renderer.layer.videoGravity = .resizeAspectFill
        vc.view.layer.addSublayer(renderer.layer)
        vc.view.clipsToBounds = true
        renderer.onSize = { [weak vc] size in vc?.preferredContentSize = size }
        let content = AVPictureInPictureController.ContentSource(activeVideoCallSourceView: source, contentViewController: vc)
        let controller = AVPictureInPictureController(contentSource: content)
        controller.canStartPictureInPictureAutomaticallyFromInline = true
        controller.delegate = self
        track?.add(renderer)
        pipTrack = track
        pip = controller
        pipVC = vc
        pipRenderer = renderer
    }

    func pictureInPictureControllerWillStartPictureInPicture(_ c: AVPictureInPictureController) {
        if let vc = pipVC { pipRenderer?.layer.frame = vc.view.bounds }
    }

    func pictureInPictureController(_ c: AVPictureInPictureController, failedToStartPictureInPictureWithError error: Error) {
        NSLog("[native-call] PiP failed: %@", error.localizedDescription)
    }
}

/// Feeds decoded WebRTC frames to an AVSampleBufferDisplayLayer: the only kind of layer the system
/// keeps drawing in a Picture in Picture window while the app is in the background.
final class SampleBufferRenderer: NSObject, RTCVideoRenderer {
    let layer = AVSampleBufferDisplayLayer()
    var onSize: ((CGSize) -> Void)?
    private var lastSize = CGSize.zero
    private var pool: CVPixelBufferPool?
    private var poolSize = CGSize.zero

    func setSize(_ size: CGSize) {}

    func renderFrame(_ frame: RTCVideoFrame?) {
        guard let frame = frame, let pixels = pixelBuffer(frame) else { return }
        var info: CMVideoFormatDescription?
        CMVideoFormatDescriptionCreateForImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: pixels, formatDescriptionOut: &info)
        guard let format = info else { return }
        var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), decodeTimeStamp: .invalid)
        var sample: CMSampleBuffer?
        CMSampleBufferCreateReadyWithImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: pixels, formatDescription: format, sampleTiming: &timing, sampleBufferOut: &sample)
        guard let s = sample else { return }
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(s, createIfNecessary: true), CFArrayGetCount(attachments) > 0 {
            let dict = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(dict, Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(), Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
        }
        let rotated = frame.rotation == ._90 || frame.rotation == ._270
        let size = rotated ? CGSize(width: CVPixelBufferGetHeight(pixels), height: CVPixelBufferGetWidth(pixels))
                           : CGSize(width: CVPixelBufferGetWidth(pixels), height: CVPixelBufferGetHeight(pixels))
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if self.layer.status == .failed { self.layer.flush() }
            self.layer.setAffineTransform(CGAffineTransform(rotationAngle: CGFloat(frame.rotation.rawValue) * .pi / 180))
            if let superlayer = self.layer.superlayer { self.layer.frame = superlayer.bounds }
            self.layer.enqueue(s)
            if size != self.lastSize, size.width > 0 { self.lastSize = size; self.onSize?(size) }
        }
    }

    /// Hardware-decoded frames are already pixel buffers; software ones (VP8) are I420 planes,
    /// copied here into a small NV12 buffer (at most 640 px wide: it only fills a floating window).
    private func pixelBuffer(_ frame: RTCVideoFrame) -> CVPixelBuffer? {
        if let cv = frame.buffer as? RTCCVPixelBuffer { return cv.pixelBuffer }
        let src = frame.buffer
        let scale = min(1, 640 / Double(max(src.width, 1)))
        let w = Int32((Double(src.width) * scale).rounded()) & ~1
        let h = Int32((Double(src.height) * scale).rounded()) & ~1
        guard w > 0, h > 0 else { return nil }
        let i420 = src.cropAndScale?(with: 0, offsetY: 0, cropWidth: src.width, cropHeight: src.height, scaleWidth: w, scaleHeight: h).toI420() ?? src.toI420()
        let size = CGSize(width: Int(i420.width), height: Int(i420.height))
        if pool == nil || poolSize != size {
            let attrs: [String: Any] = [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                kCVPixelBufferWidthKey as String: Int(size.width),
                kCVPixelBufferHeightKey as String: Int(size.height),
                kCVPixelBufferIOSurfacePropertiesKey as String: [:],
            ]
            var p: CVPixelBufferPool?
            CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, attrs as CFDictionary, &p)
            pool = p
            poolSize = size
        }
        guard let pool = pool else { return nil }
        var out: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &out)
        guard let buf = out else { return nil }
        CVPixelBufferLockBaseAddress(buf, [])
        defer { CVPixelBufferUnlockBaseAddress(buf, []) }
        let width = Int(i420.width), height = Int(i420.height)
        if let yDst = CVPixelBufferGetBaseAddressOfPlane(buf, 0)?.assumingMemoryBound(to: UInt8.self) {
            let stride = CVPixelBufferGetBytesPerRowOfPlane(buf, 0)
            for row in 0..<height {
                memcpy(yDst + row * stride, i420.dataY + row * Int(i420.strideY), width)
            }
        }
        if let uvDst = CVPixelBufferGetBaseAddressOfPlane(buf, 1)?.assumingMemoryBound(to: UInt8.self) {
            let stride = CVPixelBufferGetBytesPerRowOfPlane(buf, 1)
            let cw = (width + 1) / 2, ch = (height + 1) / 2
            for row in 0..<ch {
                let u = i420.dataU + row * Int(i420.strideU)
                let v = i420.dataV + row * Int(i420.strideV)
                let d = uvDst + row * stride
                for col in 0..<cw {
                    d[col * 2] = u[col]
                    d[col * 2 + 1] = v[col]
                }
            }
        }
        return buf
    }
}
