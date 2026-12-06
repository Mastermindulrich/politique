import Foundation
import UIKit
import WidgetKit

/// What /api/app/widget answers (app/api/app/widget/route.ts on the site).
struct WidgetData: Codable {
    struct Commune: Codable { let id: Int; let name: String }
    struct Alert: Codable { let title: String; let level: String; let kind: String; let emoji: String; let url: String }
    struct Pharmacy: Codable { let name: String; let phone: String?; let zone: String; let place: String?; let until: String }
    struct Price: Codable { let product: String; let label: String; let price: Double; let unit: String }
    struct Reminder: Codable { let label: String; let days: Int; let url: String }
    struct Sender: Codable { let name: String; let avatar: String?; let at: String }
    struct Unread: Codable { let messages: Int; let notifications: Int; let senders: [Sender] }
    struct Elus: Codable { let name: String; let avatar: String?; let text: String; let at: String; let url: String }

    let lang: String
    let commune: Commune?
    let alerts: [Alert]
    let pharmacies: [Pharmacy]
    let prices: [Price]
    let reminder: Reminder?
    let unread: Unread
    let elus: Elus?
    let updatedAt: String

    var fr: Bool { lang != "en" }
}

/// One moment of a widget: the data (or why there is none) and the photos already downloaded,
/// because a widget view cannot load anything itself.
struct PolitiqueEntry: TimelineEntry {
    enum State { case ready, signedOut, offline }
    let date: Date
    let state: State
    let data: WidgetData?
    let photos: [String: UIImage]
    /// The page the Ma commune widget shows (its arrows move it, see CommunePager).
    var page = 0

    var fr: Bool { data?.fr ?? PolitiqueShared.french }
}

enum WidgetStore {
    private static let cacheKey = "politique.widget.last"
    private static let cacheAtKey = "politique.widget.lastAt"

    /// Network first; the last good answer when the network fails (shown as it was, with its time).
    /// `fresh`: an answer younger than this is reused without asking again (a tap on the widget's
    /// arrows redraws it at once instead of waiting for the network).
    static func load(fresh: TimeInterval = 0) async -> PolitiqueEntry {
        guard var req = PolitiqueShared.request("/api/app/widget") else {
            return PolitiqueEntry(date: Date(), state: .signedOut, data: nil, photos: [:])
        }
        if fresh > 0, let at = UserDefaults.standard.object(forKey: cacheAtKey) as? Date, Date().timeIntervalSince(at) < fresh,
           let body = UserDefaults.standard.data(forKey: cacheKey), let data = try? JSONDecoder().decode(WidgetData.self, from: body) {
            return PolitiqueEntry(date: Date(), state: .ready, data: data, photos: await photos(for: data))
        }
        req.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (body, res) = try await URLSession.shared.data(for: req)
            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
            if code == 401 { return PolitiqueEntry(date: Date(), state: .signedOut, data: nil, photos: [:]) }
            if code == 200, let data = try? JSONDecoder().decode(WidgetData.self, from: body) {
                UserDefaults.standard.set(body, forKey: cacheKey)
                UserDefaults.standard.set(Date(), forKey: cacheAtKey)
                return PolitiqueEntry(date: Date(), state: .ready, data: data, photos: await photos(for: data))
            }
        } catch {}
        if let body = UserDefaults.standard.data(forKey: cacheKey), let data = try? JSONDecoder().decode(WidgetData.self, from: body) {
            return PolitiqueEntry(date: Date(), state: .ready, data: data, photos: await photos(for: data))
        }
        return PolitiqueEntry(date: Date(), state: .offline, data: nil, photos: [:])
    }

    /// Avatars of the people shown, small (a widget has a tight memory budget).
    private static func photos(for data: WidgetData) async -> [String: UIImage] {
        var urls = data.unread.senders.compactMap { $0.avatar }
        if let a = data.elus?.avatar { urls.append(a) }
        var out: [String: UIImage] = [:]
        for raw in urls.prefix(4) {
            guard let url = URL(string: raw), let (body, _) = try? await URLSession.shared.data(from: url),
                  let image = UIImage(data: body) else { continue }
            out[raw] = image.preparingThumbnail(of: CGSize(width: 96, height: 96)) ?? image
        }
        return out
    }

    static let sample: WidgetData = {
        WidgetData(
            lang: "fr",
            commune: .init(id: 1, name: "Cocody"),
            alerts: [],
            pharmacies: [
                .init(name: "Pharmacie Sainte Famille", phone: "27 22 47 76 76", zone: "COCODY - RIVIERA", place: nil, until: "2026-12-11"),
                .init(name: "Pharmacie Arnica", phone: "22 59 56 78", zone: "COCODY - RIVIERA", place: nil, until: "2026-12-11"),
            ],
            prices: [
                .init(product: "super", label: "Super sans plomb", price: 905, unit: "litre"),
                .init(product: "gasoil", label: "Gasoil", price: 725, unit: "litre"),
                .init(product: "butane_12", label: "Gaz butane 12,5 kg", price: 5200, unit: "bouteille"),
            ],
            reminder: .init(label: "Passeport", days: 23, url: "/ma-commune#rappels"),
            unread: .init(messages: 3, notifications: 5, senders: [.init(name: "Aya K.", avatar: nil, at: ISO8601DateFormatter().string(from: Date()))]),
            elus: nil,
            updatedAt: ISO8601DateFormatter().string(from: Date())
        )
    }()
}

enum Fmt {
    static func fcfa(_ v: Double) -> String {
        let f = NumberFormatter()
        f.numberStyle = .decimal
        f.locale = Locale(identifier: "fr_FR")
        f.maximumFractionDigits = 0
        return (f.string(from: NSNumber(value: v)) ?? "\(Int(v))") + " F"
    }

    /// "jusqu'au ven. 12" from 2026-12-12.
    static func until(_ day: String, fr: Bool) -> String {
        let p = DateFormatter()
        p.dateFormat = "yyyy-MM-dd"
        p.locale = Locale(identifier: "en_US_POSIX")
        guard let d = p.date(from: day) else { return day }
        let o = DateFormatter()
        o.locale = Locale(identifier: fr ? "fr_FR" : "en_GB")
        o.setLocalizedDateFormatFromTemplate("EEE d")
        return (fr ? "jusqu'au " : "until ") + o.string(from: d)
    }

    static func ago(_ iso: String, fr: Bool) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) ?? Date()
        let r = RelativeDateTimeFormatter()
        r.locale = Locale(identifier: fr ? "fr_FR" : "en_GB")
        r.unitsStyle = .short
        return r.localizedString(for: d, relativeTo: Date())
    }

    static func tel(_ phone: String) -> URL? {
        URL(string: "tel:" + phone.filter { $0.isNumber || $0 == "+" })
    }
}

/// Which page of the Ma commune widget is showing. Kept in the widget extension's own defaults:
/// the arrow buttons (CommunePageIntent) run in the same process as the widget.
enum CommunePager {
    enum Page: Int, CaseIterable { case overview, alerts, pharmacies, prices, elus, deadlines }
    private static let key = "politique.widget.communePage"

    static var current: Int {
        let n = Page.allCases.count
        return ((UserDefaults.standard.integer(forKey: key) % n) + n) % n
    }

    static func move(_ step: Int) {
        let n = Page.allCases.count
        UserDefaults.standard.set(((current + step) % n + n) % n, forKey: key)
    }
}
