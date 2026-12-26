import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import Metal
import Vision

/// Draws one camera picture with the video effects of calls and lives: colour filters, drawn styles,
/// touch-up, low light, background blur or picture, and face effects. All on the phone; no picture
/// leaves it. Same looks and same numbers as the website (lib/call-effects.ts) and Android
/// (VideoEffects.java, EffectsShader.java).
///
/// The graphics chip (Metal) draws; Apple's own person outline and face points (Vision) say where the
/// person and the face are, so the app carries no model of its own. In and out are camera pictures
/// (CVPixelBuffer) in the camera's own format: what comes after, the encoder and the screen, sees no
/// difference. Not thread-safe: one queue at a time (VideoEffects). No UIKit and no WebRTC in here, so
/// mobile/ios/checks/effects can run it on a Mac.
final class EffectsRenderer {
    /// What to draw, as the page describes it (nativeLook in lib/call-effects.ts).
    struct Look {
        enum Background { case none, blurred, picture }

        var matrix: [Float] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
        var style = 0
        var touch = false
        var low = false
        var background = Background.none
        var blur: Float = 0
        /// Names the background picture; the picture itself comes once.
        var imageKey = ""
        var face = "none"

        var plain: Bool {
            style == 0 && !touch && !low && background == .none && face == "none" && matrix == Look().matrix
        }

        init() {}

        init(_ o: [String: Any]) {
            func number(_ v: Any?) -> Float { (v as? NSNumber)?.floatValue ?? 0 }
            if let m = o["matrix"] as? [Any], m.count == 12 { matrix = m.map(number) }
            style = Int(number(o["style"]))
            touch = o["touch"] as? Bool ?? false
            low = o["low"] as? Bool ?? false
            blur = number(o["blur"])
            imageKey = o["imageKey"] as? String ?? ""
            background = blur > 0 ? .blurred : imageKey.isEmpty ? .none : .picture
            face = o["face"] as? String ?? "none"
        }
    }

    enum Failure: Error { case noGraphics, badPicture, noMask, drawing }

    /// Long side of the picture sent with effects on, as on the website (lives).
    private static let outLong = 1280.0
    /// Long side of the small copy the blurs and the outlines work on.
    private static let smallLong = 320.0
    /// Long side of the copy Vision looks at.
    private static let sightLong = 512.0

    private let device: MTLDevice
    private let commands: MTLCommandQueue
    private let cache: CVMetalTextureCache
    private let sampler: MTLSamplerState
    private let take, takeRGB, copy, blend, look, luma, chroma: MTLRenderPipelineState

    private var width = 0, height = 0
    private var upright: MTLTexture!
    private var small: MTLTexture!
    private var done: MTLTexture!
    private var sight: CVPixelBuffer!
    private var pool: CVPixelBufferPool?
    private var poolFormat: OSType = 0

    /// The outline of the person, steadied: the one in use and the one before.
    private var mask: MTLTexture?
    private var maskSpare: MTLTexture?
    private var backdrop: MTLTexture?
    private var backdropKey = ""
    private let blank: MTLTexture

    private var frame = 0
    /// How long the outline takes on this phone, in seconds (moving average): a slow phone reuses it
    /// for a frame or two instead of sending fewer images.
    private(set) var maskCost = 0.0
    private let people = EffectsRenderer.peopleRequest()
    private let sequence = VNSequenceRequestHandler()
    private let faceRequest = VNDetectFaceLandmarksRequest()

    private let art = FaceArt()
    private var smooth = FaceArt.Smoother()
    private var expr = FaceArt.Expr()
    private var reader = FaceReader()
    private(set) var points: [FaceArt.Point]?
    private var pointsAt = 0.0
    private var lastFace = "none"
    private var over: CVPixelBuffer?

    init() throws {
        guard let d = MTLCreateSystemDefaultDevice(), let q = d.makeCommandQueue() else { throw Failure.noGraphics }
        var c: CVMetalTextureCache?
        CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, d, nil, &c)
        let s = MTLSamplerDescriptor()
        s.minFilter = .linear
        s.magFilter = .linear
        s.sAddressMode = .clampToEdge
        s.tAddressMode = .clampToEdge
        guard let cache = c, let sampler = d.makeSamplerState(descriptor: s) else { throw Failure.noGraphics }
        device = d
        commands = q
        self.cache = cache
        self.sampler = sampler
        let library = try d.makeLibrary(source: EffectsRenderer.shaders, options: nil)
        func pipeline(_ fragment: String, _ format: MTLPixelFormat) throws -> MTLRenderPipelineState {
            let p = MTLRenderPipelineDescriptor()
            p.vertexFunction = library.makeFunction(name: "whole")
            p.fragmentFunction = library.makeFunction(name: fragment)
            p.colorAttachments[0].pixelFormat = format
            return try d.makeRenderPipelineState(descriptor: p)
        }
        take = try pipeline("take", .bgra8Unorm)
        takeRGB = try pipeline("takeRGB", .bgra8Unorm)
        copy = try pipeline("copy", .bgra8Unorm)
        blend = try pipeline("blend", .r8Unorm)
        look = try pipeline("look", .bgra8Unorm)
        luma = try pipeline("luma", .r8Unorm)
        chroma = try pipeline("chroma", .rg8Unorm)
        let one = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: 1, height: 1, mipmapped: false)
        guard let blank = d.makeTexture(descriptor: one) else { throw Failure.noGraphics }
        blank.replace(region: MTLRegionMake2D(0, 0, 1, 1), mipmapLevel: 0, withBytes: [UInt8](repeating: 0, count: 4), bytesPerRow: 4)
        self.blank = blank
    }

    /// No effect on: nothing of the last picture is kept for the next one.
    func rest() {
        mask = nil
        maskSpare = nil
        backdrop = nil
        backdropKey = ""
        pool = nil
        over = nil
        width = 0
        height = 0
        forgetFace()
        CVMetalTextureCacheFlush(cache, 0)
    }

    private func forgetFace() {
        points = nil
        smooth.reset()
        expr = FaceArt.Expr()
        reader = FaceReader()
        art.clear()
    }

    private static func peopleRequest() -> VNGeneratePersonSegmentationRequest {
        let r = VNGeneratePersonSegmentationRequest()
        r.qualityLevel = .balanced
        r.outputPixelFormat = kCVPixelFormatType_OneComponent8
        return r
    }

    /// Reads what a look needs from the system before its first picture (Vision takes a moment the
    /// first time). Any thread. Throws when this phone cannot do it.
    static func warm(_ k: Look) throws {
        var requests: [VNRequest] = []
        if k.background != .none { requests.append(peopleRequest()) }
        if k.face != "none" { requests.append(VNDetectFaceLandmarksRequest()) }
        guard !requests.isEmpty else { return }
        guard let b = buffer(288, 512, kCVPixelFormatType_32BGRA) else { throw Failure.noGraphics }
        try VNImageRequestHandler(cvPixelBuffer: b, options: [:]).perform(requests)
        if let p = requests.first as? VNGeneratePersonSegmentationRequest, p.results?.first == nil { throw Failure.noMask }
    }

    /// A picture file (JPEG, PNG) read into memory.
    static func picture(_ data: Data) -> CGImage? {
        guard let s = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        return CGImageSourceCreateImageAtIndex(s, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary)
    }

    // MARK: one picture

    /// `source` turned upright (`turn`: 0, 90, 180 or 270 degrees clockwise) with the look on it, `now`
    /// in seconds. `hot`: the phone is hot, so person and face are looked for less often.
    func draw(_ source: CVPixelBuffer, turn: Int, look k: Look, picture: CGImage?, now: Double, hot: Bool = false) throws -> CVPixelBuffer {
        let sw = CVPixelBufferGetWidth(source), sh = CVPixelBufferGetHeight(source)
        let side = turn == 90 || turn == 270
        try size(side ? sh : sw, side ? sw : sh)
        frame += 1
        if k.face != lastFace {
            lastFace = k.face
            forgetFace()
        }
        let wantsMask = k.background != .none, wantsFace = k.face != "none"
        if !wantsMask { mask = nil }
        // A slow or hot phone keeps the last outline for a frame or two.
        let every = min(3, (maskCost > 0.045 ? 3 : maskCost > 0.024 ? 2 : 1) + (hot ? 1 : 0))
        let newMask = wantsMask && (mask == nil || frame % every == 0)
        // The face every other frame (every third when hot), kept and steadied in between.
        let newFace = wantsFace && (points == nil || frame % (hot ? 3 : 2) == 0)

        var held: [Any] = [source]
        guard let first = commands.makeCommandBuffer() else { throw Failure.drawing }
        try takeIn(source, turn: turn, first, &held)
        if wantsMask || k.touch || (1...3).contains(k.style) {
            pass(first, small, copy, [upright], [[1 / Float(small.width), 1 / Float(small.height), 0, 0]])
        }
        if newMask || newFace {
            let t = try texture(sight, .bgra8Unorm, 0, &held)
            pass(first, t, copy, [upright], [[1 / Float(t.width), 1 / Float(t.height), 0, 0]])
            try finish(first, held)
            if newMask { try readMask() }
            if newFace { readFace(now) }
        }
        guard let last = newMask || newFace ? commands.makeCommandBuffer() : first else { throw Failure.drawing }

        // Without the outline or the picture the room would show: no image at all is better.
        if wantsMask && mask == nil { throw Failure.noMask }
        if k.background == .picture { try loadBackdrop(k.imageKey, picture) }
        var seen: [FaceArt.Point]?
        if wantsFace, let p = points, now - pointsAt < 0.4 { seen = p } else { expr = FaceArt.Expr() }

        let drawing = try drawFace(k.face, seen, now, &held)
        let w = Float(width), h = Float(height), ratio = w / h, m = k.matrix
        // "Cover": the background fills the picture, what sticks out is cropped.
        let back = backdrop.map { Float($0.width) / Float($0.height) } ?? 1
        let bx = ratio < back ? ratio / back : 1, by = ratio < back ? 1 : back / ratio
        let lens = seen.flatMap { FaceArt.lenses(k.face, $0, Double(w), Double(h)) } ?? Array(repeating: [0, 0, 0, 0], count: 3)
        let clock = Float(now.truncatingRemainder(dividingBy: 1000))
        let mode: Float = k.background == .none ? 0 : k.background == .blurred ? 1 : 2
        let numbers: [[Float]] = [
            [m[0], m[1], m[2], mode],
            [m[4], m[5], m[6], Float(k.style)],
            [m[8], m[9], m[10], k.blur],
            [m[3], m[7], m[11], k.touch ? 0.7 : 0],
            [1 / Float(small.width), 1 / Float(small.height), k.low ? 1 : 0, clock],
            [bx, by, (1 - bx) / 2, (1 - by) / 2],
            [ratio, drawing == nil ? 0 : 1, 0, 0],
        ]
        pass(last, done, look, [upright, mask ?? blank, backdrop ?? blank, small, drawing ?? blank], numbers + lens)
        let out = try giveOut(like: source, last, &held)
        try finish(last, held)
        return out
    }

    private func size(_ w0: Int, _ h0: Int) throws {
        func even(_ n: Double) -> Int { max(2, Int((n / 2).rounded()) * 2) }
        let s = min(1, EffectsRenderer.outLong / Double(max(w0, h0)))
        let w = even(Double(w0) * s), h = even(Double(h0) * s)
        if w == width && h == height { return }
        width = 0
        func part(_ long: Double) -> (Int, Int) { let k = long / Double(max(w, h)); return (even(Double(w) * k), even(Double(h) * k)) }
        let (aw, ah) = part(EffectsRenderer.smallLong), (bw, bh) = part(EffectsRenderer.sightLong)
        guard let u = target(w, h, .bgra8Unorm), let d = target(w, h, .bgra8Unorm), let s1 = target(aw, ah, .bgra8Unorm),
              let v = EffectsRenderer.buffer(bw, bh, kCVPixelFormatType_32BGRA) else { throw Failure.noGraphics }
        upright = u
        done = d
        small = s1
        sight = v
        pool = nil
        mask = nil
        maskSpare = nil
        over = nil
        forgetFace()
        width = w
        height = h
    }

    private func target(_ w: Int, _ h: Int, _ format: MTLPixelFormat) -> MTLTexture? {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: w, height: h, mipmapped: false)
        d.usage = [.renderTarget, .shaderRead]
        d.storageMode = .private
        return device.makeTexture(descriptor: d)
    }

    private static let shared: [CFString: Any] = [kCVPixelBufferIOSurfacePropertiesKey: [CFString: Any](), kCVPixelBufferMetalCompatibilityKey: true]

    private static func buffer(_ w: Int, _ h: Int, _ format: OSType) -> CVPixelBuffer? {
        var b: CVPixelBuffer?
        CVPixelBufferCreate(kCFAllocatorDefault, w, h, format, shared as CFDictionary, &b)
        return b
    }

    /// A picture in memory as the graphics chip sees it (no copy). `held` keeps it until it is drawn.
    private func texture(_ b: CVPixelBuffer, _ format: MTLPixelFormat, _ plane: Int, _ held: inout [Any]) throws -> MTLTexture {
        let flat = CVPixelBufferGetPlaneCount(b) == 0
        let w = flat ? CVPixelBufferGetWidth(b) : CVPixelBufferGetWidthOfPlane(b, plane)
        let h = flat ? CVPixelBufferGetHeight(b) : CVPixelBufferGetHeightOfPlane(b, plane)
        var t: CVMetalTexture?
        CVMetalTextureCacheCreateTextureFromImage(kCFAllocatorDefault, cache, b, nil, format, w, h, plane, &t)
        guard let c = t, let m = CVMetalTextureGetTexture(c) else { throw Failure.drawing }
        held.append(c)
        return m
    }

    private func pass(_ cb: MTLCommandBuffer, _ to: MTLTexture, _ how: MTLRenderPipelineState, _ from: [MTLTexture], _ numbers: [[Float]]) {
        let d = MTLRenderPassDescriptor()
        d.colorAttachments[0].texture = to
        d.colorAttachments[0].loadAction = .dontCare
        d.colorAttachments[0].storeAction = .store
        guard let e = cb.makeRenderCommandEncoder(descriptor: d) else { return }
        e.setRenderPipelineState(how)
        e.setFragmentSamplerState(sampler, index: 0)
        for (i, t) in from.enumerated() { e.setFragmentTexture(t, index: i) }
        let flat = numbers.flatMap { $0 }
        e.setFragmentBytes(flat, length: flat.count * MemoryLayout<Float>.stride, index: 0)
        e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        e.endEncoding()
    }

    private func finish(_ cb: MTLCommandBuffer, _ held: [Any]) throws {
        cb.commit()
        withExtendedLifetime(held) { cb.waitUntilCompleted() }
        if cb.status != .completed { throw cb.error ?? Failure.drawing }
    }

    // MARK: the camera's format, in and out

    private static func isVideoRange(_ f: OSType) -> Bool { f == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange }

    /// How this picture turns brightness and colour into red, green and blue.
    private static func colours(_ b: CVPixelBuffer, _ format: OSType) -> [[Float]] {
        let name = CVBufferCopyAttachment(b, kCVImageBufferYCbCrMatrixKey, nil) as? String
        let hd = name == kCVImageBufferYCbCrMatrix_ITU_R_709_2 as String
        let kr: Float = hd ? 0.2126 : 0.299, kb: Float = hd ? 0.0722 : 0.114
        // Full range: 0 to 255. Video range: 16 to 235 (brightness), 16 to 240 (colour).
        let range: [Float] = isVideoRange(format) ? [16 / 255, 255 / 219, 255 / 224, 0] : [0, 1, 1, 0]
        return [[kr, 1 - kr - kb, kb, 0], range]
    }

    private func takeIn(_ b: CVPixelBuffer, turn: Int, _ cb: MTLCommandBuffer, _ held: inout [Any]) throws {
        let format = CVPixelBufferGetPixelFormatType(b)
        // Where a point of the upright picture is in the camera's one.
        let place: [[Float]]
        switch turn {
        case 90: place = [[0, 1, 0, 0], [-1, 0, 1, 0]]
        case 180: place = [[-1, 0, 1, 0], [0, -1, 1, 0]]
        case 270: place = [[0, -1, 1, 0], [1, 0, 0, 0]]
        default: place = [[1, 0, 0, 0], [0, 1, 0, 0]]
        }
        switch format {
        case kCVPixelFormatType_32BGRA:
            pass(cb, upright, takeRGB, [try texture(b, .bgra8Unorm, 0, &held)], place)
        case kCVPixelFormatType_420YpCbCr8BiPlanarFullRange, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange:
            let y = try texture(b, .r8Unorm, 0, &held), c = try texture(b, .rg8Unorm, 1, &held)
            pass(cb, upright, take, [y, c], place + EffectsRenderer.colours(b, format))
        default:
            throw Failure.badPicture
        }
    }

    private func giveOut(like source: CVPixelBuffer, _ cb: MTLCommandBuffer, _ held: inout [Any]) throws -> CVPixelBuffer {
        var format = CVPixelBufferGetPixelFormatType(source)
        if format == kCVPixelFormatType_32BGRA { format = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange }
        if pool == nil || poolFormat != format {
            var attributes = EffectsRenderer.shared
            attributes[kCVPixelBufferWidthKey] = width
            attributes[kCVPixelBufferHeightKey] = height
            attributes[kCVPixelBufferPixelFormatTypeKey] = format
            pool = nil
            CVPixelBufferPoolCreate(kCFAllocatorDefault, nil, attributes as CFDictionary, &pool)
            poolFormat = format
        }
        guard let pool = pool else { throw Failure.noGraphics }
        var made: CVPixelBuffer?
        // More than eight waiting: the encoder is late, this image is dropped.
        CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(kCFAllocatorDefault, pool, [kCVPixelBufferPoolAllocationThresholdKey: 8] as CFDictionary, &made)
        guard let out = made else { throw Failure.drawing }
        CVBufferPropagateAttachments(source, out)
        let colours = EffectsRenderer.colours(source, format)
        pass(cb, try texture(out, .r8Unorm, 0, &held), luma, [done], colours)
        pass(cb, try texture(out, .rg8Unorm, 1, &held), chroma, [done], colours)
        held.append(out)
        return out
    }

    // MARK: the person

    private func readMask() throws {
        let t0 = CFAbsoluteTimeGetCurrent()
        try sequence.perform([people], on: sight)
        let cost = CFAbsoluteTimeGetCurrent() - t0
        maskCost = maskCost == 0 ? cost : maskCost * 0.9 + cost * 0.1
        guard let b = people.results?.first?.pixelBuffer else { throw Failure.noMask }
        let w = CVPixelBufferGetWidth(b), h = CVPixelBufferGetHeight(b)
        CVPixelBufferLockBaseAddress(b, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(b, .readOnly) }
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: w, height: h, mipmapped: false)
        guard let base = CVPixelBufferGetBaseAddress(b), let raw = device.makeTexture(descriptor: d) else { throw Failure.noMask }
        raw.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: base, bytesPerRow: CVPixelBufferGetBytesPerRow(b))
        // Blended with the previous one: the outline of the person stops shimmering.
        let before = mask.flatMap { $0.width == w && $0.height == h ? $0 : nil }
        let spare = maskSpare.flatMap { $0.width == w && $0.height == h ? $0 : nil }
        guard let next = spare ?? target(w, h, .r8Unorm), let cb = commands.makeCommandBuffer() else { throw Failure.drawing }
        pass(cb, next, blend, [raw, before ?? raw], [[0.65, 0, 0, 0]])
        try finish(cb, [raw])
        maskSpare = before
        mask = next
    }

    private func loadBackdrop(_ key: String, _ picture: CGImage?) throws {
        if key == backdropKey, backdrop != nil { return }
        guard let p = picture else { throw Failure.badPicture }
        let row = p.width * 4
        var bytes = [UInt8](repeating: 0, count: row * p.height)
        let drawn = bytes.withUnsafeMutableBytes { raw -> Bool in
            guard let c = CGContext(data: raw.baseAddress, width: p.width, height: p.height, bitsPerComponent: 8, bytesPerRow: row,
                                    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: EffectsRenderer.bgra) else { return false }
            c.draw(p, in: CGRect(x: 0, y: 0, width: p.width, height: p.height))
            return true
        }
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: p.width, height: p.height, mipmapped: false)
        guard drawn, let t = device.makeTexture(descriptor: d) else { throw Failure.badPicture }
        t.replace(region: MTLRegionMake2D(0, 0, p.width, p.height), mipmapLevel: 0, withBytes: bytes, bytesPerRow: row)
        backdrop = t
        backdropKey = key
    }

    // MARK: the face

    private func readFace(_ now: Double) {
        // No face found this time is no failure: the drawing waits for the next one.
        try? VNImageRequestHandler(cvPixelBuffer: sight, options: [:]).perform([faceRequest])
        func area(_ f: VNFaceObservation) -> CGFloat { f.boundingBox.width * f.boundingBox.height }
        guard let face = faceRequest.results?.max(by: { area($0) < area($1) }), let marks = face.landmarks,
              let raw = reader.read(marks, width: Double(width), height: Double(height)) else { return }
        points = smooth.apply(raw, at: now, fallbackSize: Double(width) * 0.3)
        pointsAt = now
        expr.follow(jaw: 0, smile: reader.smile, brows: reader.brows)
    }

    private static let bgra = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue

    /// The face drawing on its own see-through picture. Nil when there is nothing to draw.
    private func drawFace(_ id: String, _ at: [FaceArt.Point]?, _ now: Double, _ held: inout [Any]) throws -> MTLTexture? {
        if id == "none" || id == "bigEyes" || id == "bigHead" { return nil }
        // Three quarters of the picture's size: sharp on a phone, half the memory to move.
        let w = max(2, width * 3 / 4), h = max(2, height * 3 / 4)
        if over == nil { over = EffectsRenderer.buffer(w, h, kCVPixelFormatType_32BGRA) }
        guard let b = over else { throw Failure.noGraphics }
        CVPixelBufferLockBaseAddress(b, [])
        defer { CVPixelBufferUnlockBaseAddress(b, []) }
        guard let c = CGContext(data: CVPixelBufferGetBaseAddress(b), width: w, height: h, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(b),
                                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: EffectsRenderer.bgra) else { throw Failure.noGraphics }
        c.clear(CGRect(x: 0, y: 0, width: w, height: h))
        // First row at the top, in the picture's own pixels.
        c.translateBy(x: 0, y: CGFloat(h))
        c.scaleBy(x: CGFloat(w) / CGFloat(width), y: -CGFloat(h) / CGFloat(height))
        let pen = QuartzPen(c)
        if let p = at { art.draw(pen, id, p, at: now, expr) }
        let flying = art.particles(pen, at: now)
        c.flush()
        return at == nil && !flying ? nil : try texture(b, .bgra8Unorm, 0, &held)
    }
}

/// Turns Apple's face points into the ones the drawings use (FaceArt.P), and reads a smile and raised
/// eyebrows from them. Vision gives neither the forehead nor the cheeks: they are placed from the eyes
/// and the mouth, with the proportions of the face mesh the website uses.
struct FaceReader {
    private(set) var smile = 0.0
    private(set) var brows = 0.0
    /// This person's mouth width and eyebrow height at rest.
    private var restMouth = 0.6
    private var restBrow = 0.34

    typealias Point = FaceArt.Point

    mutating func read(_ m: VNFaceLandmarks2D, width: Double, height: Double) -> [Point]? {
        func points(_ r: VNFaceLandmarkRegion2D?) -> [Point] {
            // Vision counts from the bottom left.
            (r?.pointsInImage(imageSize: CGSize(width: width, height: height)) ?? []).map { Point(x: Double($0.x), y: height - Double($0.y)) }
        }
        return read(eyes: [points(m.leftEye), points(m.rightEye)], brows: [points(m.leftEyebrow), points(m.rightEyebrow)],
                    crest: points(m.noseCrest), outer: points(m.outerLips), inner: points(m.innerLips), contour: points(m.faceContour))
    }

    mutating func read(eyes: [[Point]], brows browPoints: [[Point]], crest: [Point], outer: [Point], inner: [Point], contour: [Point]) -> [Point]? {
        guard eyes.count == 2, eyes.allSatisfy({ $0.count > 3 }), !crest.isEmpty, outer.count > 3, inner.count > 3, contour.count > 4 else { return nil }
        func middle(_ a: [Point]) -> Point { Point(x: a.reduce(0) { $0 + $1.x } / Double(a.count), y: a.reduce(0) { $0 + $1.y } / Double(a.count)) }
        // "Left" is the picture's left here, whatever Vision calls it.
        let pair = eyes.sorted { middle($0).x < middle($1).x }
        let cl = middle(pair[0]), cr = middle(pair[1])
        let apart = FaceArt.dist(cl, cr)
        guard apart > 4 else { return nil }
        // The face's own directions: across (to the picture's right) and down.
        let ux = (cr.x - cl.x) / apart, uy = (cr.y - cl.y) / apart
        func across(_ p: Point) -> Double { p.x * ux + p.y * uy }
        func down(_ p: Point) -> Double { p.y * ux - p.x * uy }
        func most(_ a: [Point], _ by: (Point) -> Double) -> Point { a.max { by($0) < by($1) }! }
        func least(_ a: [Point], _ by: (Point) -> Double) -> Point { a.min { by($0) < by($1) }! }

        let eyeMid = FaceArt.mid(cl, cr)
        let mouthTop = least(outer, down)
        let tall = down(mouthTop) - down(eyeMid)
        let outL = least(pair[0], across), outR = most(pair[1], across)
        let span = FaceArt.dist(outL, outR)
        guard tall > 2, span > 4 else { return nil }
        func place(_ x: Double, _ y: Double) -> Point {
            Point(x: eyeMid.x + ux * x * span - uy * y * tall, y: eyeMid.y + uy * x * span + ux * y * tall)
        }

        // Vision's lips have two peaks: the middle of the mouth, at that height.
        let middleOfMouth = across(middle(outer))
        func centred(_ q: Point) -> Point {
            let a = middleOfMouth, d = down(q)
            return Point(x: a * ux - d * uy, y: a * uy + d * ux)
        }

        let mouth = (across(most(outer, across)) - across(least(outer, across))) / span
        smile = FaceReader.lift(mouth, &restMouth, from: 1.06, over: 0.16)
        let high = browPoints.filter { !$0.isEmpty }.map { down(eyeMid) - down(middle($0)) }
        if !high.isEmpty { brows = FaceReader.lift(high.reduce(0, +) / Double(high.count) / span, &restBrow, from: 1.12, over: 0.25) }

        var p = [Point](repeating: Point(), count: FaceArt.P.allCases.count)
        func set(_ i: FaceArt.P, _ q: Point) { p[i.rawValue] = q }
        set(.left, least(contour, across))
        set(.right, most(contour, across))
        set(.eyeOutL, outL)
        set(.eyeInL, most(pair[0], across))
        set(.eyeOutR, outR)
        set(.eyeUpL, least(pair[0], down))
        set(.eyeLowL, most(pair[0], down))
        set(.eyeUpR, least(pair[1], down))
        set(.eyeLowR, most(pair[1], down))
        set(.top, place(0, -0.88))
        set(.nose, most(crest, down))
        set(.lipUp, centred(least(inner, down)))
        set(.lipLow, centred(most(inner, down)))
        set(.mouthTop, centred(mouthTop))
        set(.cheekL1, place(-0.52, 0.585))
        set(.cheekL2, place(-0.52, 0.585))
        set(.cheekR1, place(0.52, 0.585))
        set(.cheekR2, place(0.52, 0.585))
        set(.chin, most(contour, down))
        return p
    }

    /// How far `now` is above this person's resting value, 0 to 1. The resting value follows quickly
    /// downwards and slowly upwards, and not at all during the expression itself.
    static func lift(_ now: Double, _ rest: inout Double, from: Double, over: Double) -> Double {
        let up = max(0, min(1, (now / rest - from) / over))
        if now < rest { rest += (now - rest) * 0.2 } else if up < 0.2 { rest += (now - rest) * 0.02 }
        return up
    }
}

/// FaceArt's pen on a Core Graphics picture whose first row is at the top.
private final class QuartzPen: FacePen {
    private struct State {
        var color: UInt32 = 0xFF000000
        var shade: (gradient: CGGradient, radial: Bool, a: CGPoint, b: CGPoint, r: CGFloat)?
    }

    private let c: CGContext
    private let space = CGColorSpaceCreateDeviceRGB()
    private var state = State()
    private var kept: [State] = []

    init(_ c: CGContext) { self.c = c }

    private func cg(_ argb: UInt32) -> CGColor {
        func part(_ shift: UInt32) -> CGFloat { CGFloat((argb >> shift) & 0xFF) / 255 }
        return CGColor(colorSpace: space, components: [part(16), part(8), part(0), part(24)]) ?? CGColor(gray: 0, alpha: 1)
    }

    // Opacity and "glow" are the context's own state, so it keeps them.
    func save() {
        c.saveGState()
        kept.append(state)
    }

    func restore() {
        c.restoreGState()
        if let s = kept.popLast() { state = s }
    }

    func translate(_ x: Double, _ y: Double) { c.translateBy(x: CGFloat(x), y: CGFloat(y)) }
    func rotate(_ radians: Double) { c.rotate(by: CGFloat(radians)) }
    func scale(_ x: Double, _ y: Double) { c.scaleBy(x: CGFloat(x), y: CGFloat(y)) }
    func alpha(_ a: Double) { c.setAlpha(CGFloat(max(0, min(1, a)))) }
    func glow(_ on: Bool) { c.setBlendMode(on ? .plusLighter : .normal) }

    func color(_ argb: UInt32) {
        state.color = argb
        state.shade = nil
    }

    private func gradient(_ colors: [UInt32], _ at: [Double]) -> CGGradient? {
        CGGradient(colorsSpace: space, colors: colors.map(cg) as CFArray, locations: at.map { CGFloat($0) })
    }

    func linear(_ x0: Double, _ y0: Double, _ x1: Double, _ y1: Double, _ colors: [UInt32], _ at: [Double]) {
        state.shade = gradient(colors, at).map { ($0, false, CGPoint(x: x0, y: y0), CGPoint(x: x1, y: y1), 0) }
    }

    func radial(_ x: Double, _ y: Double, _ r: Double, _ colors: [UInt32], _ at: [Double]) {
        state.shade = gradient(colors, at).map { ($0, true, CGPoint(x: x, y: y), CGPoint(x: x, y: y), CGFloat(max(0.1, r))) }
    }

    func begin() { c.beginPath() }
    func move(_ x: Double, _ y: Double) { c.move(to: CGPoint(x: x, y: y)) }
    func line(_ x: Double, _ y: Double) { c.addLine(to: CGPoint(x: x, y: y)) }
    func quad(_ cx: Double, _ cy: Double, _ x: Double, _ y: Double) { c.addQuadCurve(to: CGPoint(x: x, y: y), control: CGPoint(x: cx, y: cy)) }

    func curve(_ ax: Double, _ ay: Double, _ bx: Double, _ by: Double, _ x: Double, _ y: Double) {
        c.addCurve(to: CGPoint(x: x, y: y), control1: CGPoint(x: ax, y: ay), control2: CGPoint(x: bx, y: by))
    }

    func close() { c.closePath() }
    func circle(_ x: Double, _ y: Double, _ r: Double) { oval(x, y, r, r, 0) }

    func oval(_ x: Double, _ y: Double, _ rx: Double, _ ry: Double, _ turn: Double) {
        let t = CGAffineTransform(translationX: CGFloat(x), y: CGFloat(y)).rotated(by: CGFloat(turn))
        let p = CGMutablePath()
        p.addEllipse(in: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2), transform: t)
        c.addPath(p)
    }

    func round(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double) {
        let corner = CGFloat(max(0, min(r, min(w, h) / 2)))
        c.addPath(CGPath(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerWidth: corner, cornerHeight: corner, transform: nil))
    }

    /// Fills the path that is there. It stays for an outline afterwards, as on the web canvas.
    func fill() {
        guard let path = c.path else { return }
        paint(path)
        c.beginPath()
        c.addPath(path)
    }

    private func paint(_ path: CGPath) {
        guard let s = state.shade else {
            c.beginPath()
            c.addPath(path)
            c.setFillColor(cg(state.color))
            c.fillPath()
            return
        }
        c.saveGState()
        c.beginPath()
        c.addPath(path)
        c.clip()
        let ends: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        if s.radial {
            c.drawRadialGradient(s.gradient, startCenter: s.a, startRadius: 0, endCenter: s.b, endRadius: s.r, options: ends)
        } else {
            c.drawLinearGradient(s.gradient, start: s.a, end: s.b, options: ends)
        }
        c.restoreGState()
    }

    func stroke(_ argb: UInt32, _ width: Double) {
        guard let path = c.path else { return }
        c.setStrokeColor(cg(argb))
        c.setLineWidth(CGFloat(width))
        c.strokePath()
        c.beginPath()
        c.addPath(path)
    }

    func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double) {
        paint(CGPath(rect: CGRect(x: x, y: y, width: w, height: h), transform: nil))
    }
}

extension EffectsRenderer {
    /// Compiled when the first effect is picked (a few milliseconds, then kept by the system). "look"
    /// is the website's one-pass shader, line for line. (0, 0) is the picture's top left everywhere.
    static let shaders = """
    #include <metal_stdlib>
    using namespace metal;

    struct V { float4 at [[position]]; float2 v; };

    vertex V whole(uint i [[vertex_id]]) {
      float2 p = float2(i == 1 ? 3. : -1., i == 2 ? 3. : -1.);
      return { float4(p, 0, 1), float2((p.x + 1) * .5, (1 - p.y) * .5) };
    }

    typedef texture2d<float> Tex;

    // The camera's picture, upright. n: two rows that place the point, then the colours and the range.
    fragment float4 take(V in [[stage_in]], Tex y [[texture(0)]], Tex c [[texture(1)]], sampler s [[sampler(0)]], constant float4 *n [[buffer(0)]]) {
      float2 q = float2(dot(n[0].xy, in.v) + n[0].z, dot(n[1].xy, in.v) + n[1].z);
      float l = (y.sample(s, q).r - n[3].x) * n[3].y;
      float2 d = (c.sample(s, q).rg - 128. / 255.) * n[3].z;
      float3 k = n[2].xyz;
      float r = l + d.y * 2. * (1. - k.x), b = l + d.x * 2. * (1. - k.z);
      return float4(saturate(float3(r, (l - k.x * r - k.z * b) / k.y, b)), 1);
    }

    fragment float4 takeRGB(V in [[stage_in]], Tex p [[texture(0)]], sampler s [[sampler(0)]], constant float4 *n [[buffer(0)]]) {
      return float4(p.sample(s, float2(dot(n[0].xy, in.v) + n[0].z, dot(n[1].xy, in.v) + n[1].z)).rgb, 1);
    }

    // And back to the camera's format, brightness then colour (half the size).
    fragment float4 luma(V in [[stage_in]], Tex p [[texture(0)]], sampler s [[sampler(0)]], constant float4 *n [[buffer(0)]]) {
      return float4(dot(p.sample(s, in.v).rgb, n[0].xyz) / n[1].y + n[1].x);
    }

    fragment float4 chroma(V in [[stage_in]], Tex p [[texture(0)]], sampler s [[sampler(0)]], constant float4 *n [[buffer(0)]]) {
      float3 c = p.sample(s, in.v).rgb;
      float l = dot(c, n[0].xyz);
      float2 d = float2((c.b - l) / (2. * (1. - n[0].z)), (c.r - l) / (2. * (1. - n[0].x)));
      return float4(d / n[1].z + 128. / 255., 0, 1);
    }

    // A smaller copy (four readings per point, so fine detail does not shimmer).
    fragment float4 copy(V in [[stage_in]], Tex p [[texture(0)]], sampler s [[sampler(0)]], constant float4 *n [[buffer(0)]]) {
      float2 e = n[0].xy * .25;
      return (p.sample(s, in.v + float2(-e.x, -e.y)) + p.sample(s, in.v + float2(e.x, -e.y)) + p.sample(s, in.v + float2(-e.x, e.y)) + p.sample(s, in.v + e)) * .25;
    }

    fragment float4 blend(V in [[stage_in]], Tex now [[texture(0)]], Tex before [[texture(1)]], sampler s [[sampler(0)]], constant float4 *n [[buffer(0)]]) {
      return float4(mix(before.sample(s, in.v).r, now.sample(s, in.v).r, n[0].x));
    }

    static float3 blurS(Tex p, sampler s, float2 px, float2 q, float r) {
      float3 c = p.sample(s, q).rgb;
      for (int i = 0; i < 12; i++) {
        float a = float(i) * .5235988 + (r > 2. ? .26 : 0.);
        float2 d = float2(cos(a), sin(a)) * px;
        c += p.sample(s, q + d * r).rgb;
        c += p.sample(s, q + d * r * .62).rgb;
        c += p.sample(s, q + d * r * .3).rgb;
      }
      return c / 37.;
    }

    static float lumS(Tex p, sampler s, float2 q) { return dot(p.sample(s, q).rgb, float3(.299, .587, .114)); }

    // outline strength (Sobel on the small copy)
    static float edge(Tex p, sampler s, float2 e, float2 q) {
      float tl = lumS(p, s, q + float2(-e.x, -e.y)), t = lumS(p, s, q + float2(0., -e.y)), tr = lumS(p, s, q + float2(e.x, -e.y));
      float l = lumS(p, s, q + float2(-e.x, 0.)), r = lumS(p, s, q + float2(e.x, 0.));
      float bl = lumS(p, s, q + float2(-e.x, e.y)), b = lumS(p, s, q + float2(0., e.y)), br = lumS(p, s, q + float2(e.x, e.y));
      return length(float2(tr + 2. * r + br - tl - 2. * l - bl, bl + 2. * b + br - tl - 2. * t - tr));
    }

    static float hash(float2 p) { return fract(precise::sin(dot(p, float2(12.9898, 78.233))) * 43758.5453); }
    static float3 hue(float h) { return clamp(abs(fmod(h * 6. + float3(0., 4., 2.), float3(6.)) - 3.) - 1., 0., 1.); }

    fragment float4 look(V in [[stage_in]], Tex uVid [[texture(0)]], Tex uMask [[texture(1)]], Tex uBg [[texture(2)]],
                         Tex uSmall [[texture(3)]], Tex uOver [[texture(4)]], sampler s [[sampler(0)]], constant float4 *n [[buffer(0)]]) {
      float uBgMode = n[0].w, uStyle = n[1].w, uBlur = n[2].w, uTouch = n[3].w;
      float2 uPx = n[4].xy;
      float uLow = n[4].z, uTime = n[4].w, uAspect = n[6].x;
      int style = int(uStyle + .5);
      float2 q = in.v;
      // up to three lenses (centre, radius, strength) that enlarge what is under them
      for (int i = 7; i < 10; i++) {
        float4 w = n[i];
        if (w.z > 0.) {
          float2 d = (q - w.xy) * float2(uAspect, 1.);
          float f = clamp(length(d) / w.z, 0., 1.);
          q = w.xy + (q - w.xy) * (1. - w.w * (1. - f * f));
        }
      }
      // pixel art: one colour per block, about 56 blocks across
      if (style == 6) { float2 k = float2(56., 56. / uAspect); q = (floor(q * k) + .5) / k; }
      float3 c = uVid.sample(s, q).rgb;
      if (style == 4) {
        // old video tape: colours slipping sideways, a rolling line, grain
        float j = (hash(float2(floor(uTime * 12.), floor(q.y * 90.))) - .5) * .004;
        float tear = smoothstep(.985, 1., sin(q.y * 3. - uTime * 1.7)) * .02;
        c = float3(uVid.sample(s, q + float2(.006 + j + tear, 0.)).r, uVid.sample(s, q + float2(j + tear, 0.)).g, uVid.sample(s, q - float2(.006 - j - tear, 0.)).b);
      }
      float m = 1.;
      if (uBgMode > .5) m = smoothstep(.35, .75, uMask.sample(s, q).r);
      if (uTouch > 0.) { float3 b = blurS(uSmall, s, uPx, q, 1.4); float d = length(c - b); c = mix(c, b, uTouch * exp(-d * d * 60.) * m); }
      if (uBgMode > 1.5) c = mix(uBg.sample(s, in.v * n[5].xy + n[5].zw).rgb, c, m);
      else if (uBgMode > .5) c = mix(blurS(uSmall, s, uPx, q, uBlur), c, m);
      if (uLow > 0.) c = min(pow(c, float3(1. / (1. + uLow * .8))) * (1. + uLow * .12), 1.);
      c = float3(dot(n[0].xyz, c), dot(n[1].xyz, c), dot(n[2].xyz, c)) + n[3].xyz;
      if (style == 1) {
        // cartoon: flat colours with dark outlines
        float3 b = mix(c, blurS(uSmall, s, uPx, q, 1.), .6);
        c = floor(b * 5. + .5) / 5.;
        c = mix(c, float3(.06), smoothstep(.28, .55, edge(uSmall, s, uPx, q)));
      } else if (style == 2) {
        // pencil sketch on paper
        float e = smoothstep(.08, .45, edge(uSmall, s, uPx, q));
        float shade = .82 + .18 * smoothstep(.15, .6, dot(c, float3(.299, .587, .114)));
        c = float3(1., .98, .94) * shade * (.97 + .03 * hash(q * 900.)) * (1. - e * .85);
      } else if (style == 3) {
        // neon: glowing outlines whose colour turns slowly, on a dark picture
        c = c * .18 + hue(fract(uTime * .08 + q.y * .5)) * smoothstep(.12, .5, edge(uSmall, s, uPx, q)) * 1.4;
      } else if (style == 4) {
        c *= .9 + .1 * sin(q.y * 900.);
        c += (hash(q * 700. + uTime) - .5) * .07;
      } else if (style == 5) {
        // heat camera: dark blue (cold) to white (hot), from brightness
        float l = dot(c, float3(.299, .587, .114));
        c = l < .25 ? mix(float3(0., 0., .2), float3(.45, 0., .75), l * 4.)
          : l < .5 ? mix(float3(.45, 0., .75), float3(.95, .1, .2), (l - .25) * 4.)
          : l < .75 ? mix(float3(.95, .1, .2), float3(1., .8, 0.), (l - .5) * 4.)
          : mix(float3(1., .8, 0.), float3(1.), (l - .75) * 4.);
      }
      c = clamp(c, 0., 1.);
      // the face drawing, already multiplied by its own opacity
      if (n[6].y > .5) { float4 d = uOver.sample(s, in.v); c = c * (1. - d.a) + d.rgb; }
      return float4(c, 1.);
    }
    """
}
