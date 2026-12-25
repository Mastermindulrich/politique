import Capacitor
import UIKit

/// Apple's own Liquid Glass under the phone tab bar, on iOS 26 and later (Ulrich, 2026-12-09: the
/// bar should stretch and mirror the picture behind it at its edges, as Instagram's and YouTube's
/// do). A web page cannot bend what is behind it, so the app draws the bar natively, exactly where
/// the page's own bar sits, and the page's bar steps aside (app/components/shell/native-tab-bar.tsx).
///
/// The page stays in charge of everything: it says where the bar is, what each cell shows (tab,
/// filled when current, badge, the member's picture), how far the bar has faded on scroll, and when
/// it must go (anything covering the screen: a sheet, a conversation, the keyboard, the tour, a call).
/// A tap here is sent back to the page, which clicks its own tab, so navigation, the "tap again to go
/// to the top" rule and the haptics stay the page's.
///
/// Below iOS 26 `available` says no and the page keeps its own bar.
@objc(PolitiqueTabBarPlugin)
public class PolitiqueTabBarPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PolitiqueTabBarPlugin"
    public let jsName = "PolitiqueTabBar"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fade", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "hide", returnType: CAPPluginReturnPromise),
    ]

    /// The bar, once made. Typed loosely so this file still compiles for older systems.
    private var bar: UIView?

    @objc func available(_ call: CAPPluginCall) {
        if #available(iOS 26.0, *) {
            call.resolve(["ok": true])
        } else {
            call.resolve(["ok": false])
        }
    }

    /// frame: {x, y, width, height} in CSS pixels of the page; items: [{symbol, on, badge, avatar}];
    /// dark: the page's resolved theme; fade: 0 (there) to 1 (gone).
    @objc func show(_ call: CAPPluginCall) {
        guard #available(iOS 26.0, *) else {
            call.resolve(["shown": false])
            return
        }
        let f = call.getObject("frame") ?? [:]
        let css = CGRect(
            x: (f["x"] as? NSNumber)?.doubleValue ?? 0,
            y: (f["y"] as? NSNumber)?.doubleValue ?? 0,
            width: (f["width"] as? NSNumber)?.doubleValue ?? 0,
            height: (f["height"] as? NSNumber)?.doubleValue ?? 0
        )
        let items: [GlassTabBar.Item] = (call.getArray("items") as? [[String: Any]] ?? []).map {
            GlassTabBar.Item(
                symbol: $0["symbol"] as? String ?? "circle",
                on: $0["on"] as? Bool ?? false,
                big: $0["big"] as? Bool ?? false,
                badge: $0["badge"] as? String ?? "",
                avatar: $0["avatar"] as? String ?? "",
                label: $0["label"] as? String ?? ""
            )
        }
        let dark = call.getBool("dark") ?? false
        let fade = call.getDouble("fade") ?? 0
        DispatchQueue.main.async {
            guard let web = self.bridge?.webView, let host = web.superview, css.width > 0, css.height > 0 else {
                call.resolve(["shown": false])
                return
            }
            let bar = (self.bar as? GlassTabBar) ?? {
                let made = GlassTabBar()
                made.onTap = { [weak self] index in self?.notifyListeners("tap", data: ["index": index]) }
                self.bar = made
                return made
            }()
            if bar.superview !== host { host.addSubview(bar) }
            host.bringSubviewToFront(bar)
            let zoom = web.pageZoom
            // A frame is only right on an unscaled view: the scroll fade may have left the bar shrunk.
            bar.transform = .identity
            bar.frame = CGRect(
                x: web.frame.minX + css.minX * zoom,
                y: web.frame.minY + css.minY * zoom,
                width: css.width * zoom,
                height: css.height * zoom
            )
            bar.overrideUserInterfaceStyle = dark ? .dark : .light
            bar.update(items)
            bar.setFade(fade, glide: false)
            bar.isHidden = false
            call.resolve(["shown": true])
        }
    }

    /// The bar fading on scroll, painted from the page's scroll handler. glide: let it finish on its own.
    @objc func fade(_ call: CAPPluginCall) {
        let p = call.getDouble("p") ?? 0
        let glide = call.getBool("glide") ?? false
        DispatchQueue.main.async {
            if #available(iOS 26.0, *), let bar = self.bar as? GlassTabBar { bar.setFade(p, glide: glide) }
            call.resolve()
        }
    }

    @objc func hide(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.bar?.isHidden = true
            call.resolve()
        }
    }
}

/// The capsule itself: real glass, the page's tabs as SF Symbols, a soft pill under the current one.
@available(iOS 26.0, *)
final class GlassTabBar: UIView {
    struct Item: Equatable {
        var symbol: String
        var on: Bool
        var big: Bool
        var badge: String
        var avatar: String
        var label: String
    }

    var onTap: ((Int) -> Void)?

    private let glass: UIVisualEffectView = {
        let effect = UIGlassEffect()
        effect.isInteractive = true
        let view = UIVisualEffectView(effect: effect)
        view.cornerConfiguration = .capsule()
        return view
    }()
    private let pill = UIView()
    private let row = UIStackView()
    private var cells: [Cell] = []
    private var items: [Item] = []
    private var fade: Double = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        addSubview(glass)
        pill.isUserInteractionEnabled = false
        pill.backgroundColor = UIColor.label.withAlphaComponent(0.08)
        pill.cornerConfiguration = .capsule()
        glass.contentView.addSubview(pill)
        row.axis = .horizontal
        row.distribution = .fillEqually
        row.alignment = .fill
        glass.contentView.addSubview(row)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.frame = bounds
        row.frame = bounds.insetBy(dx: 5, dy: 5)
        placePill(animated: false)
    }

    func update(_ next: [Item]) {
        if next.count != cells.count {
            cells.forEach { $0.removeFromSuperview() }
            cells = next.indices.map { i in
                let cell = Cell()
                cell.addAction(UIAction { [weak self] _ in self?.onTap?(i) }, for: .touchUpInside)
                row.addArrangedSubview(cell)
                return cell
            }
        }
        let moved = next.firstIndex(where: { $0.on }) != items.firstIndex(where: { $0.on })
        for (cell, item) in zip(cells, next) { cell.show(item) }
        items = next
        setNeedsLayout()
        layoutIfNeeded()
        placePill(animated: moved)
    }

    private func placePill(animated: Bool) {
        guard let i = items.firstIndex(where: { $0.on }), i < cells.count else {
            pill.alpha = 0
            return
        }
        let target = row.convert(cells[i].frame, to: glass.contentView)
        let apply = {
            self.pill.frame = target
            self.pill.alpha = 1
        }
        if animated && pill.alpha > 0 {
            UIView.animate(withDuration: 0.42, delay: 0, usingSpringWithDamping: 0.78, initialSpringVelocity: 0.4, options: [.beginFromCurrentState, .allowUserInteraction], animations: apply)
        } else {
            apply()
        }
    }

    /// 0: there. 1: gone, and taps go to the page underneath.
    func setFade(_ p: Double, glide: Bool) {
        let p = min(max(p, 0), 1)
        fade = p
        let apply = {
            self.alpha = CGFloat(1 - p)
            let s = CGFloat(1 - 0.06 * p)
            self.transform = CGAffineTransform(scaleX: s, y: s)
        }
        isUserInteractionEnabled = p < 0.6
        if glide {
            UIView.animate(withDuration: 0.3, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseOut], animations: apply)
        } else {
            apply()
        }
    }

    /// One tab: a symbol (or the member's picture) and its badge.
    final class Cell: UIControl {
        private let icon = UIImageView()
        private let badge = UILabel()
        private var avatarURL = ""
        private static var pictures: [String: UIImage] = [:]

        override init(frame: CGRect) {
            super.init(frame: frame)
            icon.contentMode = .scaleAspectFit
            icon.isUserInteractionEnabled = false
            addSubview(icon)
            badge.font = .systemFont(ofSize: 10, weight: .bold)
            badge.textColor = .white
            badge.textAlignment = .center
            badge.backgroundColor = UIColor(red: 240 / 255, green: 124 / 255, blue: 0, alpha: 1)
            badge.layer.cornerRadius = 8.5
            badge.layer.masksToBounds = true
            badge.isHidden = true
            addSubview(badge)
        }

        required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

        private var big = false
        private var isAvatar = false

        func show(_ item: Item) {
            big = item.big
            accessibilityLabel = item.label
            accessibilityTraits = item.on ? [.button, .selected] : .button
            isAccessibilityElement = true
            if item.symbol == "avatar" {
                isAvatar = true
                icon.tintColor = nil
                icon.layer.cornerRadius = 15
                icon.layer.masksToBounds = true
                icon.layer.borderWidth = item.on ? 2 : 0
                icon.layer.borderColor = UIColor(red: 10 / 255, green: 122 / 255, blue: 74 / 255, alpha: 1).cgColor
                icon.contentMode = .scaleAspectFill
                loadAvatar(item.avatar)
            } else {
                isAvatar = false
                icon.layer.cornerRadius = 0
                icon.layer.borderWidth = 0
                icon.contentMode = .scaleAspectFit
                let config = UIImage.SymbolConfiguration(pointSize: item.big ? 27 : 21, weight: item.on ? .semibold : .regular)
                let name = item.on ? "\(item.symbol).fill" : item.symbol
                icon.image = UIImage(systemName: name, withConfiguration: config) ?? UIImage(systemName: item.symbol, withConfiguration: config)
                icon.tintColor = item.on
                    ? UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 111 / 255, green: 207 / 255, blue: 158 / 255, alpha: 1) : UIColor(red: 10 / 255, green: 107 / 255, blue: 67 / 255, alpha: 1) }
                    : UIColor.label.withAlphaComponent(0.82)
            }
            badge.text = item.badge
            badge.isHidden = item.badge.isEmpty
            setNeedsLayout()
        }

        private func loadAvatar(_ url: String) {
            guard url != avatarURL else { return }
            avatarURL = url
            let fallback = UIImage(systemName: "person.crop.circle.fill")
            guard !url.isEmpty, let u = URL(string: url) else {
                icon.image = fallback
                icon.tintColor = .secondaryLabel
                return
            }
            if let kept = Cell.pictures[url] {
                icon.image = kept
                return
            }
            icon.image = fallback
            icon.tintColor = .secondaryLabel
            URLSession.shared.dataTask(with: u) { [weak self] data, _, _ in
                guard let data = data, let image = UIImage(data: data) else { return }
                DispatchQueue.main.async {
                    Cell.pictures[url] = image
                    if self?.avatarURL == url { self?.icon.image = image }
                }
            }.resume()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            let side: CGFloat = isAvatar ? 30 : (big ? 34 : 28)
            icon.frame = CGRect(x: (bounds.width - side) / 2, y: (bounds.height - side) / 2, width: side, height: side)
            let text = badge.text ?? ""
            let w = max(17, CGFloat(text.count) * 6 + 8)
            badge.frame = CGRect(x: icon.frame.maxX - w / 2, y: icon.frame.minY - 5, width: w, height: 17)
        }

        override var isHighlighted: Bool {
            didSet {
                UIView.animate(withDuration: 0.15) {
                    self.icon.transform = self.isHighlighted ? CGAffineTransform(scaleX: 0.9, y: 0.9) : .identity
                }
            }
        }
    }
}
