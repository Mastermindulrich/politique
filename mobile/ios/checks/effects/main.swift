// Runs the iPhone's video effects (EffectsRenderer.swift, FaceArt.swift) on a Mac and compares them with
// the website's. website.json holds what the website's own shader and face model give for face.jpg
// (a public-domain NASA portrait): 24 x 32 averages per look, and the 19 face points.
//   swiftc -O mobile/ios/App/App/{FaceArt,EffectsRenderer}.swift mobile/ios/checks/effects/main.swift -o /tmp/effects && /tmp/effects mobile/ios/checks/effects
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let site = try JSONSerialization.jsonObject(with: Data(contentsOf: folder.appendingPathComponent("website.json"))) as! [String: Any]
let photo = EffectsRenderer.picture(try Data(contentsOf: folder.appendingPathComponent("face.jpg")))!
let W = photo.width, H = photo.height
var problems = 0
func check(_ ok: Bool, _ what: String) {
    print(ok ? "ok      \(what)" : "PROBLEM \(what)")
    if !ok { problems += 1 }
}

typealias Pixels = [UInt8] // RGBA rows, first row at the top

func pixels(_ i: CGImage) -> Pixels {
    var p = Pixels(repeating: 0, count: i.width * i.height * 4)
    p.withUnsafeMutableBytes {
        CGContext(data: $0.baseAddress, width: i.width, height: i.height, bitsPerComponent: 8, bytesPerRow: i.width * 4,
                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            .draw(i, in: CGRect(x: 0, y: 0, width: i.width, height: i.height))
    }
    return p
}

/// The picture as a camera held `turn` degrees off would give it.
func camera(_ p: Pixels, _ w: Int, _ h: Int, turn: Int, format: OSType) -> CVPixelBuffer {
    let cw = turn % 180 == 0 ? w : h, ch = turn % 180 == 0 ? h : w
    var b: CVPixelBuffer!
    CVPixelBufferCreate(nil, cw, ch, format, [kCVPixelBufferIOSurfacePropertiesKey: [String: Any](), kCVPixelBufferMetalCompatibilityKey: true] as [CFString: Any] as CFDictionary, &b)
    func at(_ x: Int, _ y: Int) -> (Double, Double, Double) {
        let (ux, uy) = turn == 90 ? (w - 1 - y, x) : turn == 180 ? (w - 1 - x, h - 1 - y) : turn == 270 ? (y, h - 1 - x) : (x, y)
        let o = (uy * w + ux) * 4
        return (Double(p[o]), Double(p[o + 1]), Double(p[o + 2]))
    }
    CVPixelBufferLockBaseAddress(b, [])
    defer { CVPixelBufferUnlockBaseAddress(b, []) }
    if format == kCVPixelFormatType_32BGRA {
        let base = CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: UInt8.self), row = CVPixelBufferGetBytesPerRow(b)
        for y in 0..<ch { for x in 0..<cw { let c = at(x, y), o = y * row + x * 4; base[o] = UInt8(c.2); base[o + 1] = UInt8(c.1); base[o + 2] = UInt8(c.0); base[o + 3] = 255 } }
        return b
    }
    let video = format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    let ky = video ? 219.0 / 255 : 1, kc = video ? 224.0 / 255 : 1, off = video ? 16.0 : 0
    let yb = CVPixelBufferGetBaseAddressOfPlane(b, 0)!.assumingMemoryBound(to: UInt8.self), yr = CVPixelBufferGetBytesPerRowOfPlane(b, 0)
    let cb = CVPixelBufferGetBaseAddressOfPlane(b, 1)!.assumingMemoryBound(to: UInt8.self), cr = CVPixelBufferGetBytesPerRowOfPlane(b, 1)
    func byte(_ v: Double) -> UInt8 { UInt8(max(0, min(255, v.rounded()))) }
    for y in 0..<ch {
        for x in 0..<cw {
            let c = at(x, y), l = 0.299 * c.0 + 0.587 * c.1 + 0.114 * c.2
            yb[y * yr + x] = byte(l * ky + off)
            if x % 2 == 0 && y % 2 == 0 {
                cb[y / 2 * cr + x] = byte((c.2 - l) / 1.772 * kc + 128)
                cb[y / 2 * cr + x + 1] = byte((c.0 - l) / 1.402 * kc + 128)
            }
        }
    }
    return b
}

func seen(_ b: CVPixelBuffer) -> Pixels {
    let w = CVPixelBufferGetWidth(b), h = CVPixelBufferGetHeight(b)
    let video = CVPixelBufferGetPixelFormatType(b) == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    let ky = video ? 255.0 / 219 : 1, kc = video ? 255.0 / 224 : 1, off = video ? 16.0 : 0
    CVPixelBufferLockBaseAddress(b, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(b, .readOnly) }
    let yb = CVPixelBufferGetBaseAddressOfPlane(b, 0)!.assumingMemoryBound(to: UInt8.self), yr = CVPixelBufferGetBytesPerRowOfPlane(b, 0)
    let cb = CVPixelBufferGetBaseAddressOfPlane(b, 1)!.assumingMemoryBound(to: UInt8.self), cr = CVPixelBufferGetBytesPerRowOfPlane(b, 1)
    func byte(_ v: Double) -> UInt8 { UInt8(max(0, min(255, v.rounded()))) }
    var p = Pixels(repeating: 255, count: w * h * 4)
    for y in 0..<h {
        for x in 0..<w {
            let l = (Double(yb[y * yr + x]) - off) * ky, c = y / 2 * cr + x / 2 * 2
            let u = (Double(cb[c]) - 128) * kc, v = (Double(cb[c + 1]) - 128) * kc
            let r = l + 1.402 * v, bl = l + 1.772 * u, o = (y * w + x) * 4
            p[o] = byte(r); p[o + 1] = byte((l - 0.299 * r - 0.114 * bl) / 0.587); p[o + 2] = byte(bl)
        }
    }
    return p
}

func grid(_ p: Pixels) -> [Double] {
    var g: [Double] = []
    for y in 0..<32 {
        for x in 0..<24 {
            var t = [0.0, 0.0, 0.0]
            for j in 0..<20 { for i in 0..<20 { let o = ((y * 20 + j) * W + x * 20 + i) * 4; for k in 0..<3 { t[k] += Double(p[o + k]) } } }
            g += t.map { $0 / 400 }
        }
    }
    return g
}
func apart(_ a: [Double], _ b: [Double]) -> Double { zip(a, b).reduce(0) { $0 + abs($1.0 - $1.1) } / Double(a.count) }

let photoPixels = pixels(photo)
let full = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
let upright = camera(photoPixels, W, H, turn: 0, format: full)
let renderer = try EffectsRenderer()

// 1. Every colour, style and lens look, against the website's own pictures.
let looks = site["looks"] as! [String: [String: Any]]
for (name, one) in looks.sorted(by: { $0.key < $1.key }) {
    let look = EffectsRenderer.Look(one["look"] as! [String: Any])
    // Outline and face points come from another model here: looked at below.
    if look.background != .none || look.face != "none" { continue }
    let want = [UInt8](Data(base64Encoded: one["grid"] as! String)!).map(Double.init)
    let got = grid(seen(try renderer.draw(upright, turn: 0, look: look, picture: nil, now: 12.34)))
    let d = apart(want, got)
    check(d < 3, String(format: "%@: %.2f of 255 from the website", name, d))
}

// 2. Every way a camera can be held, and every format it can give.
let plain = [UInt8](Data(base64Encoded: looks["none-none-none--"]!["grid"] as! String)!).map(Double.init)
for (label, format) in [("full range", full), ("video range", kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange), ("BGRA", kCVPixelFormatType_32BGRA)] {
    for turn in [0, 90, 180, 270] {
        let out = try renderer.draw(camera(photoPixels, W, H, turn: turn, format: format), turn: turn, look: .init(), picture: nil, now: 1)
        let d = CVPixelBufferGetWidth(out) == W && CVPixelBufferGetHeight(out) == H ? apart(plain, grid(seen(out))) : 255
        check(d < 2, String(format: "%@ turned %d: %.2f", label, turn, d))
    }
}

// 3. The person's outline: another background behind, the same person in front.
var green = EffectsRenderer.Look()
green.background = .picture
green.imageKey = "green"
let wall = CGContext(data: nil, width: 90, height: 60, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
wall.setFillColor(CGColor(red: 0, green: 0.8, blue: 0, alpha: 1))
wall.fill(CGRect(x: 0, y: 0, width: 90, height: 60))
var sheet: [Pixels] = []
do {
    try EffectsRenderer.warm(green)
    var out: CVPixelBuffer!
    for i in 0..<4 { out = try renderer.draw(upright, turn: 0, look: green, picture: wall.makeImage(), now: 2 + Double(i) / 30) }
    let p = seen(out)
    sheet.append(p)
    func colour(_ x: Int, _ y: Int) -> [Int] { (0..<3).map { Int(p[(y * W + x) * 4 + $0]) } }
    func close(_ a: [Int], _ b: [Int]) -> Bool { zip(a, b).allSatisfy { abs($0 - $1) < 14 } }
    // Beside the neck: wall. Middle of the face: the person.
    for (x, y) in [(40, 60), (330, 100), (60, 190)] { print("        at", x, y, colour(x, y)) }
    check(close(colour(330, 100), [0, 204, 0]), "the wall is replaced")
    let o = (150 * W + 204) * 4
    check(close(colour(204, 150), (0..<3).map { Int(photoPixels[o + $0]) }), "the face is not")
    print(String(format: "        outline: %.1f ms", renderer.maskCost * 1000))
} catch { check(false, "outline: \(error)") }

// 4. Apple's face points where the website's are.
var crown = EffectsRenderer.Look()
crown.face = "crown"
_ = try renderer.draw(upright, turn: 0, look: crown, picture: nil, now: 3)
let flat = (site["points"] as! [NSNumber]).map(\.doubleValue)
let want = stride(from: 0, to: flat.count, by: 2).map { FaceArt.Point(x: flat[$0], y: flat[$0 + 1]) }
if let got = renderer.points {
    let wide = FaceArt.dist(want[0], want[1])
    for i in FaceArt.P.allCases {
        let a = want[i.rawValue], b = got[i.rawValue]
        print(String(format: "        %@ website %.0f,%.0f  here %.0f,%.0f  apart %.2f of the face's width", "\(i)", a.x, a.y, b.x, b.y, FaceArt.dist(a, b) / wide))
    }
    let far = FaceArt.P.allCases.map { FaceArt.dist(want[$0.rawValue], got[$0.rawValue]) / wide }
    check(far.max()! < 0.2 && far.reduce(0, +) / Double(far.count) < 0.09, String(format: "face points: %.3f apart on average, %.3f at most", far.reduce(0, +) / Double(far.count), far.max()!))
} else { check(false, "no face found") }

// 5. The face drawings are the website's: every number each one sends to the canvas, in one sum
// (tests/native-effects.test.mts, FaceArtTest.java).
final class Counter: FacePen {
    var n = 0, total = 0.0
    private var paint: [(Double?, UInt32)] = [(nil, 0xFF000000)], place: [Double] = [], opacity = 1.0, glowing = false
    private var kept: [([(Double?, UInt32)], [Double], Double, Bool)] = []
    private func add(_ v: Double...) { for x in v { total += x * Double(n % 101 + 1); n += 1 } }
    private func put() {
        for x in place { add(x) }
        for (at, c) in paint { if let a = at { add(a) }; add(Double(c) / 1e6) }
        add(opacity, glowing ? 1 : 0)
    }
    func save() { kept.append((paint, place, opacity, glowing)) }
    func restore() { (paint, place, opacity, glowing) = kept.removeLast() }
    func translate(_ x: Double, _ y: Double) { add(x, y) }
    func rotate(_ radians: Double) { add(radians) }
    func scale(_ x: Double, _ y: Double) { add(x, y) }
    func alpha(_ a: Double) { opacity = a }
    func glow(_ on: Bool) { glowing = on }
    func color(_ argb: UInt32) { paint = [(nil, argb)]; place = [] }
    func linear(_ x0: Double, _ y0: Double, _ x1: Double, _ y1: Double, _ colors: [UInt32], _ at: [Double]) { place = [x0, y0, x1, y1]; paint = zip(at, colors).map { ($0, $1) } }
    func radial(_ x: Double, _ y: Double, _ r: Double, _ colors: [UInt32], _ at: [Double]) { place = [x, y, r]; paint = zip(at, colors).map { ($0, $1) } }
    func begin() {}
    func move(_ x: Double, _ y: Double) { add(x, y) }
    func line(_ x: Double, _ y: Double) { add(x, y) }
    func quad(_ cx: Double, _ cy: Double, _ x: Double, _ y: Double) { add(cx, cy, x, y) }
    func curve(_ ax: Double, _ ay: Double, _ bx: Double, _ by: Double, _ x: Double, _ y: Double) { add(ax, ay, bx, by, x, y) }
    func close() {}
    func circle(_ x: Double, _ y: Double, _ r: Double) { add(x, y, r) }
    func oval(_ x: Double, _ y: Double, _ rx: Double, _ ry: Double, _ turn: Double) { add(x, y, rx, ry, turn) }
    func round(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double) { add(x, y, w, h, r) }
    func fill() { put() }
    func stroke(_ argb: UInt32, _ width: Double) { add(Double(argb) / 1e6, width) }
    func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double) { add(x, y, w, h); put() }
}
let drawings = try JSONSerialization.jsonObject(with: Data(contentsOf: folder.appendingPathComponent("drawings.json"))) as! [String: [NSNumber]]
for (id, sum) in drawings.sorted(by: { $0.key < $1.key }) {
    var seed = 1
    let art = FaceArt(random: { seed = seed * 16807 % 2147483647; return Double(seed) / 2147483647 })
    var doing = FaceArt.Expr()
    (doing.jaw, doing.smile, doing.brows) = (0.5, 0.8, 0.6)
    let pen = Counter()
    for i in 0..<4 { art.draw(pen, id, want, at: 10 + Double(i) / 30, doing); art.particles(pen, at: 10 + Double(i) / 30) }
    check(pen.n == sum[0].intValue && abs(pen.total - sum[1].doubleValue) < 0.05, "\(id): \(pen.n) values, the website's drawing")
}

// 6. Every face effect draws something, and the pictures for whoever wants to look.
for id in ["puppy", "dragon", "crown", "sash", "shades", "party", "hearts", "tears", "moustache", "blush", "tongue", "civ", "bigEyes", "bigHead"] {
    var k = EffectsRenderer.Look()
    k.face = id
    var out: CVPixelBuffer!
    for i in 0..<12 { out = try renderer.draw(upright, turn: 0, look: k, picture: nil, now: 10 + Double(i) / 30) }
    let p = seen(out)
    sheet.append(p)
    let d = apart(plain, grid(p))
    check(d > 0.3, String(format: "%@ changes the picture (%.2f)", id, d))
}
let t0 = Date()
var all = green
all.face = "dragon"
all.touch = true
for i in 0..<30 { _ = try renderer.draw(upright, turn: 0, look: all, picture: wall.makeImage(), now: 20 + Double(i) / 30) }
print(String(format: "everything at once: %.1f ms per picture", Date().timeIntervalSince(t0) / 30 * 1000))

let sw = 160, sh = 213, across = 5
let page = CGContext(data: nil, width: sw * across, height: sh * 3, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
page.interpolationQuality = .high
for (i, p) in sheet.enumerated() {
    let one = CGImage(width: W, height: H, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: W * 4, space: CGColorSpaceCreateDeviceRGB(),
                      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue), provider: CGDataProvider(data: Data(p) as CFData)!, decode: nil, shouldInterpolate: true, intent: .defaultIntent)!
    page.draw(one, in: CGRect(x: i % across * sw, y: (2 - i / across) * sh, width: sw, height: sh))
}
let jpeg = NSMutableData()
let file = CGImageDestinationCreateWithData(jpeg, "public.jpeg" as CFString, 1, nil)!
CGImageDestinationAddImage(file, page.makeImage()!, [kCGImageDestinationLossyCompressionQuality: 0.6] as CFDictionary)
CGImageDestinationFinalize(file)
// In the log, because that is what a check can always be read from.
print("SHEET \((jpeg as Data).base64EncodedString())")
print(problems == 0 ? "All the same as the website." : "\(problems) problems.")
exit(problems == 0 ? 0 : 1)
