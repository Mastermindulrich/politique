import Foundation

/// What a face drawing needs, named after the web canvas. Colours are 0xAARRGGBB; save/restore keep everything.
protocol FacePen: AnyObject {
    func save()
    func restore()
    func translate(_ x: Double, _ y: Double)
    func rotate(_ radians: Double)
    func scale(_ x: Double, _ y: Double)
    func alpha(_ a: Double)
    /// Light added to what is under it (fire).
    func glow(_ on: Bool)
    func color(_ argb: UInt32)
    func linear(_ x0: Double, _ y0: Double, _ x1: Double, _ y1: Double, _ colors: [UInt32], _ at: [Double])
    func radial(_ x: Double, _ y: Double, _ r: Double, _ colors: [UInt32], _ at: [Double])
    func begin()
    func move(_ x: Double, _ y: Double)
    func line(_ x: Double, _ y: Double)
    func quad(_ cx: Double, _ cy: Double, _ x: Double, _ y: Double)
    func curve(_ ax: Double, _ ay: Double, _ bx: Double, _ by: Double, _ x: Double, _ y: Double)
    func close()
    func circle(_ x: Double, _ y: Double, _ r: Double)
    func oval(_ x: Double, _ y: Double, _ rx: Double, _ ry: Double, _ turn: Double)
    func round(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ r: Double)
    func fill()
    func stroke(_ argb: UInt32, _ width: Double)
    func rect(_ x: Double, _ y: Double, _ w: Double, _ h: Double)
}

/// The face effects of calls and lives (puppy, dragon, crown, sash...), drawn with plain shapes: our
/// own artwork, the same drawings as lib/call-effects.ts on the website and FaceArt.java on Android.
/// Nothing here touches the screen or the camera: the shapes go to a FacePen (EffectsRenderer).
final class FaceArt {
    struct Point {
        var x = 0.0
        var y = 0.0
    }

    /// The points of a face the drawings use, in picture pixels, (0, 0) at the top left. "L" is the
    /// picture's left. Named after the website's face mesh points (FaceArt.java, MESH).
    enum P: Int, CaseIterable {
        case left, right, eyeOutL, eyeInL, eyeOutR, eyeUpL, eyeLowL, eyeUpR, eyeLowR
        case top, nose, lipUp, lipLow, mouthTop, cheekL1, cheekL2, cheekR1, cheekR2, chin
    }

    /// What the face is doing, 0 to 1.
    struct Expr {
        var jaw = 0.0
        var smile = 0.0
        var brows = 0.0

        mutating func follow(jaw j: Double, smile s: Double, brows b: Double) {
            jaw = jaw * 0.4 + j * 0.6
            smile = smile * 0.4 + s * 0.6
            brows = brows * 0.4 + b * 0.6
        }
    }

    /// Steadies the face points between frames with the "1€ filter" (Casiez, Roussel and Vogel, CHI
    /// 2012, public method): strong smoothing while the face is still, light while it moves. Speeds
    /// are in face widths per second, so it behaves the same near or far.
    struct Smoother {
        private var x: [Point] = []
        private var dx: [Point] = []
        private var t = 0.0

        mutating func reset() { x = [] }

        private static func alpha(_ dt: Double, _ cut: Double) -> Double {
            let tau = 1 / (2 * Double.pi * cut)
            return 1 / (1 + tau / dt)
        }

        /// `t` in seconds.
        mutating func apply(_ raw: [Point], at now: Double, fallbackSize: Double) -> [Point] {
            if x.count != raw.count || now - t > 0.6 {
                x = raw
                dx = Array(repeating: Point(), count: raw.count)
                t = now
                return x
            }
            let a = raw[P.left.rawValue], b = raw[P.right.rawValue]
            var size = hypot(b.x - a.x, b.y - a.y)
            if size <= 0 { size = fallbackSize }
            let dt = max(0.001, now - t)
            t = now
            let aD = Smoother.alpha(dt, 1)
            func step(_ raw: Double, _ x: inout Double, _ dx: inout Double) {
                dx += aD * ((raw - x) / size / dt - dx)
                x += Smoother.alpha(dt, 1.5 + 3 * abs(dx)) * (raw - x)
            }
            for i in raw.indices {
                step(raw[i].x, &x[i].x, &dx[i].x)
                step(raw[i].y, &x[i].y, &dx[i].y)
            }
            return x
        }
    }

    private enum Kind { case fire, heart, confetti }
    private struct Part {
        var kind: Kind
        var x: Double, y: Double, vx: Double, vy: Double
        var life: Double, size: Double, rot: Double, vr: Double
        var col: UInt32
        var age = 0.0
    }
    private static let maxParts = 220

    private let random: () -> Double
    private var parts: [Part] = []
    private var last = 0.0

    init(random: @escaping () -> Double = { Double.random(in: 0..<1) }) { self.random = random }

    func clear() { parts = [] }

    private func rnd(_ a: Double, _ b: Double) -> Double { a + random() * (b - a) }

    private func add(_ p: Part) {
        if parts.count >= FaceArt.maxParts { parts.removeFirst() }
        parts.append(p)
    }

    /// `a` (0 to 1) over the colour 0xRRGGBB.
    static func tint(_ rgb: UInt32, _ a: Double) -> UInt32 {
        (UInt32((max(0, min(1, a)) * 255).rounded()) << 24) | (rgb & 0xFFFFFF)
    }

    /// Fire, hearts and confetti in the air: moved to `sec` and drawn. False when there is none.
    @discardableResult
    func particles(_ c: FacePen, at sec: Double) -> Bool {
        let dt = last > 0 ? min(0.05, sec - last) : 0.033
        last = sec
        if parts.isEmpty { return false }
        var keep: [Part] = []
        keep.reserveCapacity(parts.count)
        for var q in parts {
            q.age += dt
            if q.age >= q.life { continue }
            q.x += q.vx * dt
            q.y += q.vy * dt
            q.rot += q.vr * dt
            switch q.kind {
            case .confetti: q.vy += q.size * 14 * dt // falls
            case .fire: q.vy -= q.size * 9 * dt // hot air rises
            case .heart: q.vx += sin(q.age * 6 + q.rot) * q.size * 2 * dt // sways
            }
            keep.append(q)
            let k = q.age / q.life
            c.save()
            c.translate(q.x, q.y)
            switch q.kind {
            case .fire:
                let r = q.size * (0.7 + k * 2.2)
                let a = (1 - k) * 0.85
                let core = k < 0.35 ? FaceArt.tint(0xFFF5B4, a) : FaceArt.tint(0xFFAA28, a)
                let flame = k < 0.5 ? FaceArt.tint(0xFF7814, a * 0.7) : FaceArt.tint(0xDC3214, a * 0.6)
                c.glow(true)
                c.radial(0, 0, r, [core, flame, FaceArt.tint(0x78140A, 0)], [0, 0.5, 1])
                c.begin()
                c.circle(0, 0, r)
                c.fill()
            case .heart:
                c.alpha(k < 0.15 ? k / 0.15 : 1 - max(0, (k - 0.6) / 0.4))
                c.rotate(sin(q.rot) * 0.3)
                c.color(q.col)
                FaceArt.heart(c, q.size * (0.7 + min(1, k * 4) * 0.3))
            case .confetti:
                c.alpha(1 - max(0, (k - 0.7) / 0.3))
                c.rotate(q.rot)
                c.color(q.col)
                c.rect(-q.size / 2, -q.size / 4, q.size, q.size / 2)
            }
            c.restore()
        }
        parts = keep
        return !keep.isEmpty
    }

    private static func heart(_ c: FacePen, _ s: Double) {
        c.begin()
        c.move(0, s * 0.35)
        c.curve(-s * 0.9, -s * 0.25, -s * 0.45, -s * 0.95, 0, -s * 0.45)
        c.curve(s * 0.45, -s * 0.95, s * 0.9, -s * 0.25, 0, s * 0.35)
        c.fill()
    }

    static func dist(_ a: Point, _ b: Point) -> Double { hypot(a.x - b.x, a.y - b.y) }
    static func mid(_ a: Point, _ b: Point) -> Point { Point(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2) }

    /// The lenses the shader applies (centre x, centre y, radius, strength; three of them), in picture
    /// units (height = 1): what makes big eyes and the big head. Nil when the effect has none.
    static func lenses(_ id: String, _ p: [Point], _ w: Double, _ h: Double) -> [[Float]]? {
        func at(_ i: P) -> Point { p[i.rawValue] }
        let none: [Float] = [0, 0, 0, 0]
        if id == "bigEyes" {
            let r = Float(dist(at(.eyeOutL), at(.eyeInL)) * 2.1 / h)
            let l = mid(at(.eyeUpL), at(.eyeLowL)), e = mid(at(.eyeUpR), at(.eyeLowR))
            return [[Float(l.x / w), Float(l.y / h), r, 0.5], [Float(e.x / w), Float(e.y / h), r, 0.5], none]
        }
        if id == "bigHead" {
            let c = mid(at(.top), at(.chin)), tall = dist(at(.top), at(.chin))
            return [[Float(c.x / w), Float((c.y - tall * 0.05) / h), Float(tall / h), 0.34], none, none]
        }
        return nil
    }

    private func at(_ c: FacePen, _ q: Point, _ rot: Double, _ draw: () -> Void) {
        c.save()
        c.translate(q.x, q.y)
        c.rotate(rot)
        draw()
        c.restore()
    }

    private static let party: [UInt32] = [0xFFFFD23F, 0xFF3BCEAC, 0xFFEE4266, 0xFF540D6E, 0xFF0EAD69]
    private static let hearts: [UInt32] = [0xFFFF2E63, 0xFFFF6F91, 0xFFFF9AB3, 0xFFE0245E]

    /// Draws one face effect over the picture, at time `t` (seconds). `p`: one point per case of `P`.
    func draw(_ c: FacePen, _ id: String, _ p: [Point], at t: Double, _ ex: Expr) {
        func pt(_ i: P) -> Point { p[i.rawValue] }
        let w = FaceArt.dist(pt(.left), pt(.right))
        if w < 20 { return }
        let roll = atan2(pt(.eyeOutR).y - pt(.eyeOutL).y, pt(.eyeOutR).x - pt(.eyeOutL).x)
        let eyeL = FaceArt.mid(pt(.eyeUpL), pt(.eyeLowL)), eyeR = FaceArt.mid(pt(.eyeUpR), pt(.eyeLowR))
        let eyeW = FaceArt.dist(pt(.eyeOutL), pt(.eyeInL))
        let top = pt(.top), nose = pt(.nose)
        let mouthOpen = FaceArt.dist(pt(.lipUp), pt(.lipLow)) / w
        // Mouth open: from the expression when it is known, else from the lips' gap.
        let jaw = max(ex.jaw, min(1, max(0, (mouthOpen - 0.04) * 8)))
        let cheeks = [FaceArt.mid(pt(.cheekL1), pt(.cheekL2)), FaceArt.mid(pt(.cheekR1), pt(.cheekR2))]

        switch id {
        case "puppy":
            // Floppy ears hanging from the top of the head, swaying a little.
            for side in [-1.0, 1.0] {
                at(c, top, roll) {
                    c.translate(side * w * 0.36, w * 0.04)
                    c.rotate(side * (0.18 + sin(t * 2.6 + side) * 0.05))
                    let l2 = w * 0.5, w2 = side * w * 0.26
                    c.linear(0, 0, 0, l2, [0xFF9A6435, 0xFF5C3519], [0, 1])
                    c.begin()
                    c.move(-w2 * 0.25, -w * 0.02)
                    c.curve(w2 * 0.9, -w * 0.06, w2 * 1.25, l2 * 0.55, w2 * 0.7, l2)
                    c.curve(w2 * 0.35, l2 * 1.08, -w2 * 0.1, l2 * 0.8, -w2 * 0.15, l2 * 0.45)
                    c.close()
                    c.fill()
                    c.linear(0, 0, 0, l2, [0xFFC48A5A, 0xFF8A5532], [0, 1])
                    c.begin()
                    c.move(w2 * 0.12, l2 * 0.12)
                    c.curve(w2 * 0.7, l2 * 0.12, w2 * 0.85, l2 * 0.6, w2 * 0.6, l2 * 0.85)
                    c.curve(w2 * 0.35, l2 * 0.9, w2 * 0.1, l2 * 0.6, w2 * 0.12, l2 * 0.12)
                    c.fill()
                }
            }
            at(c, nose, roll) {
                c.color(0xFFA8744A)
                c.begin()
                c.oval(0, w * 0.04, w * 0.16, w * 0.11, 0)
                c.fill()
                c.color(0xFF1C1210)
                c.begin()
                c.oval(0, -w * 0.005, w * 0.07, w * 0.045, 0)
                c.fill()
                c.color(0x70FFFFFF)
                c.begin()
                c.oval(-w * 0.02, -w * 0.02, w * 0.02, w * 0.01, 0)
                c.fill()
            }
            if mouthOpen > 0.06 { tongue(c, pt(.lipLow), w, roll, w * min(0.32, mouthOpen * 2.6)) }
        case "tongue":
            tongue(c, pt(.lipLow), w, roll, w * (mouthOpen > 0.05 ? min(0.38, 0.14 + mouthOpen * 2.4) : 0.1))
        case "hearts":
            let pulse = 1 + sin(t * 6) * 0.08
            c.color(0xFFFF2E63)
            for e in [eyeL, eyeR] { at(c, e, roll) { FaceArt.heart(c, eyeW * 1.35 * pulse) } }
            c.color(0xCCFF6F91)
            for i in 0..<5 {
                let a = t * 0.8 + (Double(i) * Double.pi * 2) / 5
                at(c, Point(x: top.x + cos(a) * w * 0.62, y: top.y + w * 0.1 + sin(a) * w * 0.25), 0) { FaceArt.heart(c, w * 0.08) }
            }
            // A smile sends hearts flying up from the cheeks.
            if ex.smile > 0.4 && random() < 0.25 + ex.smile * 0.4 {
                let q = random() < 0.5 ? cheeks[0] : cheeks[1]
                let vx = rnd(-0.3, 0.3) * w, vy = -rnd(0.9, 1.5) * w, life = rnd(1.4, 2.1), size = w * rnd(0.07, 0.12), rot = rnd(0, 6)
                let col = FaceArt.hearts[min(3, Int(random() * 4))]
                add(Part(kind: .heart, x: q.x, y: q.y, vx: vx, vy: vy, life: life, size: size, rot: rot, vr: 0, col: col))
            }
        case "shades":
            at(c, FaceArt.mid(eyeL, eyeR), roll) {
                let d = FaceArt.dist(eyeL, eyeR)
                let lw = eyeW * 1.55, lh = eyeW * 1.05, line = w * 0.014
                for side in [-1.0, 1.0] {
                    c.linear(0, -lh, 0, lh, [0xFF2A2F38, 0xFF05070A], [0, 1])
                    c.begin()
                    c.round(side * d / 2 - lw / 2, -lh / 2, lw, lh, lh * 0.45)
                    c.fill()
                    c.stroke(0xFFC9A227, line)
                    c.color(0x33FFFFFF)
                    c.begin()
                    c.oval(side * d / 2 - lw * 0.2, -lh * 0.15, lw * 0.12, lh * 0.08, -0.5)
                    c.fill()
                }
                c.begin()
                c.move(-d / 2 + lw / 2, -lh * 0.15)
                c.quad(0, -lh * 0.4, d / 2 - lw / 2, -lh * 0.15)
                c.stroke(0xFFC9A227, line)
            }
        case "crown":
            at(c, top, roll) {
                let cw = w * 0.78, ch = w * 0.34, y0 = -w * 0.06
                c.linear(0, y0 - ch, 0, y0, [0xFFFFE27A, 0xFFD39B14], [0, 1])
                c.begin()
                c.move(-cw / 2, y0)
                for i in 0...10 { c.line(-cw / 2 + (cw * Double(i)) / 10, i % 2 == 0 ? y0 - ch : y0 - ch * 0.45) }
                c.line(cw / 2, y0)
                c.close()
                c.fill()
                c.stroke(0xFF9C6B00, w * 0.012)
                let jewels: [UInt32] = [0xFFE63946, 0xFF2A9D8F, 0xFFE63946]
                for (i, col) in jewels.enumerated() {
                    c.color(col)
                    c.begin()
                    c.circle(-cw / 4 + (Double(i) * cw) / 4, y0 - ch * 0.2, w * 0.032)
                    c.fill()
                }
            }
        case "civ":
            for q in cheeks {
                at(c, q, roll) {
                    let sw = w * 0.045
                    let cols: [UInt32] = [0xFFF77F00, 0xFFF7F7F2, 0xFF009E60]
                    c.alpha(0.88)
                    for (i, col) in cols.enumerated() {
                        c.color(col)
                        c.begin()
                        c.round((Double(i) - 1.5) * sw, -w * 0.08, sw, w * 0.16, sw * 0.3)
                        c.fill()
                    }
                }
            }
        case "tears":
            for e in [eyeL, eyeR] {
                for i in 0..<3 {
                    let ph = (t * 0.9 + Double(i) / 3).truncatingRemainder(dividingBy: 1)
                    at(c, e, roll) {
                        c.color(FaceArt.tint(0x5AAAFF, 0.9 - ph * 0.6))
                        let y = eyeW * 0.6 + ph * w * 0.55, r = eyeW * (0.22 - ph * 0.05)
                        c.begin()
                        c.move(0, y - r * 1.8)
                        c.quad(r * 1.1, y, 0, y + r)
                        c.quad(-r * 1.1, y, 0, y - r * 1.8)
                        c.fill()
                    }
                }
            }
        case "party":
            at(c, top, roll) {
                c.rotate(-0.25)
                let hh = w * 0.55
                c.linear(-w * 0.2, 0, w * 0.2, 0, [0xFF7B2FF7, 0xFFF107A3], [0, 1])
                c.begin()
                c.move(-w * 0.2, -w * 0.02)
                c.line(0, -w * 0.02 - hh)
                c.line(w * 0.2, -w * 0.02)
                c.close()
                c.fill()
                c.color(0xFFFFD23F)
                c.begin()
                c.circle(0, -w * 0.02 - hh, w * 0.05)
                c.fill()
            }
            for i in 0..<18 {
                let ph = (t * 0.35 + Double(i) / 18).truncatingRemainder(dividingBy: 1)
                c.save()
                c.translate(top.x + sin(Double(i) * 12.9) * w * 0.9, top.y - w * 0.4 + ph * w * 1.9)
                c.rotate(t * 3 + Double(i))
                c.color(FaceArt.party[i % 5])
                c.rect(-w * 0.018, -w * 0.008, w * 0.036, w * 0.016)
                c.restore()
            }
            // Eyebrows up (surprise) or a shout: a burst of confetti.
            if ex.brows > 0.45 || jaw > 0.55 {
                for _ in 0..<4 {
                    let a = rnd(-Double.pi * 0.9, -Double.pi * 0.1), sp = rnd(1.2, 2.4) * w
                    let life = rnd(1.4, 2.2), size = w * rnd(0.04, 0.07), rot = rnd(0, 6), vr = rnd(-9, 9)
                    let col = FaceArt.party[min(4, Int(random() * 5))]
                    add(Part(kind: .confetti, x: top.x, y: top.y - w * 0.3, vx: cos(a) * sp, vy: sin(a) * sp, life: life, size: size, rot: rot, vr: vr, col: col))
                }
            }
        case "dragon":
            // Little horns, and fire when the mouth opens.
            for side in [-1.0, 1.0] {
                at(c, top, roll) {
                    c.translate(side * w * 0.26, -w * 0.02)
                    c.rotate(side * 0.35)
                    c.scale(1.5, 1.5)
                    c.linear(0, 0, 0, -w * 0.3, [0xFF2F7D32, 0xFFC9E265], [0, 1])
                    c.begin()
                    c.move(-w * 0.07, 0)
                    c.quad(-w * 0.02, -w * 0.2, side * w * 0.06, -w * 0.32)
                    c.quad(w * 0.03, -w * 0.14, w * 0.07, 0)
                    c.close()
                    c.fill()
                }
            }
            if jaw > 0.22 {
                let m = FaceArt.mid(pt(.lipUp), pt(.lipLow))
                // Out of the mouth, towards the picture's bottom and sideways with the head.
                let dir = atan2(m.y - nose.y, m.x - nose.x)
                for _ in 0..<(4 + Int((jaw * 5).rounded())) {
                    let a = dir + rnd(-0.45, 0.45), sp = w * rnd(1.6, 2.8) * (0.6 + jaw)
                    let fx = m.x + rnd(-0.03, 0.03) * w, life = rnd(0.5, 0.85), size = w * rnd(0.08, 0.13)
                    add(Part(kind: .fire, x: fx, y: m.y, vx: cos(a) * sp, vy: sin(a) * sp, life: life, size: size, rot: 0, vr: 0, col: 0))
                }
            }
        case "sash":
            sash(c, pt(.chin), w, roll, t)
        case "moustache":
            at(c, FaceArt.mid(nose, pt(.mouthTop)), roll) {
                let mw = w * 0.32
                c.color(0xFF24160F)
                c.begin()
                c.move(0, -mw * 0.08)
                c.curve(mw * 0.25, -mw * 0.25, mw * 0.5, -mw * 0.05, mw * 0.62, -mw * 0.2)
                c.curve(mw * 0.55, mw * 0.12, mw * 0.25, mw * 0.18, 0, mw * 0.06)
                c.curve(-mw * 0.25, mw * 0.18, -mw * 0.55, mw * 0.12, -mw * 0.62, -mw * 0.2)
                c.curve(-mw * 0.5, -mw * 0.05, -mw * 0.25, -mw * 0.25, 0, -mw * 0.08)
                c.fill()
            }
        case "blush":
            for q in cheeks {
                c.radial(q.x, q.y, w * 0.13, [FaceArt.tint(0xFF698C, 0.55), FaceArt.tint(0xFF698C, 0)], [0, 1])
                c.begin()
                c.circle(q.x, q.y, w * 0.13)
                c.fill()
            }
            c.color(0xFFFFF6C2)
            for i in 0..<6 {
                let n = Double(i)
                let s = w * 0.035 * (0.4 + (sin(t * 4 + n * 1.7) + 1) / 2)
                at(c, Point(x: top.x + cos(n * 1.05) * w * 0.6, y: top.y + w * 0.15 + sin(n * 1.05) * w * 0.45), 0) {
                    c.begin()
                    c.move(0, -s)
                    c.line(s * 0.25, -s * 0.25)
                    c.line(s, 0)
                    c.line(s * 0.25, s * 0.25)
                    c.line(0, s)
                    c.line(-s * 0.25, s * 0.25)
                    c.line(-s, 0)
                    c.line(-s * 0.25, -s * 0.25)
                    c.close()
                    c.fill()
                }
            }
        default:
            break
        }
    }

    private func tongue(_ c: FacePen, _ lip: Point, _ w: Double, _ roll: Double, _ len: Double) {
        at(c, lip, roll) {
            let tw = w * 0.17, line = w * 0.012
            c.color(0xFFE8576E)
            c.begin()
            c.move(-tw / 2, 0)
            c.line(-tw / 2, len)
            c.quad(0, len + tw * 0.9, tw / 2, len)
            c.line(tw / 2, 0)
            c.close()
            c.fill()
            c.stroke(0xFFB8324A, line)
            c.begin()
            c.move(0, len * 0.15)
            c.line(0, len * 0.85)
            c.stroke(0xFFB8324A, line)
        }
    }

    /// A mayor's sash in the national colours, across the chest, with a gold rosette.
    private func sash(_ c: FacePen, _ chin: Point, _ w: Double, _ roll: Double, _ t: Double) {
        let dx = -sin(roll), dy = cos(roll)
        let a = Point(x: chin.x + dx * w * 0.3 - dy * w * 1.45, y: chin.y + dy * w * 0.3 + dx * w * 1.45)
        let b = Point(x: chin.x + dx * w * 2.35 + dy * w * 1.2, y: chin.y + dy * w * 2.35 - dx * w * 1.2)
        let len = FaceArt.dist(a, b), bw = w * 0.34
        let flag: [UInt32] = [0xFFF77F00, 0xFFF5F5F0, 0xFF009E60]
        c.save()
        c.translate(a.x, a.y)
        c.rotate(atan2(b.y - a.y, b.x - a.x))
        for (i, col) in flag.enumerated() {
            c.color(col)
            c.rect(0, -bw / 2 + (Double(i) * bw) / 3, len, bw / 3 + 0.5)
        }
        c.color(FaceArt.tint(0, 0.18))
        c.rect(0, bw / 2 - bw * 0.06, len, bw * 0.06)
        // A shine that runs along the sash.
        let sx = (t * 0.35).truncatingRemainder(dividingBy: 1) * len * 1.4 - len * 0.2
        c.linear(sx - w * 0.2, 0, sx + w * 0.2, 0, [FaceArt.tint(0xFFFFFF, 0), FaceArt.tint(0xFFFFFF, 0.35), FaceArt.tint(0xFFFFFF, 0)], [0, 0.5, 1])
        c.rect(0, -bw / 2, len, bw)
        c.restore()
        c.save()
        c.translate(chin.x + dx * w * 1.45, chin.y + dy * w * 1.45)
        for i in 0..<12 {
            c.rotate(Double.pi / 6)
            c.color(i % 2 != 0 ? 0xFFE2B23A : 0xFFF7D774)
            c.begin()
            c.oval(0, -w * 0.09, w * 0.035, w * 0.07, 0)
            c.fill()
        }
        c.color(0xFFC8941F)
        c.begin()
        c.circle(0, 0, w * 0.07)
        c.fill()
        c.color(0xFFF7D774)
        c.begin()
        c.circle(0, 0, w * 0.045)
        c.fill()
        c.restore()
    }
}
