import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Look

extension Color {
    static let pqOrange = Color(red: 240 / 255, green: 124 / 255, blue: 0)
    static let pqGreen = Color(red: 10 / 255, green: 122 / 255, blue: 74 / 255)
    static let pqGreenLight = Color(red: 60 / 255, green: 207 / 255, blue: 142 / 255)
}

private struct Green: ViewModifier {
    @Environment(\.colorScheme) var scheme
    func body(content: Content) -> some View { content.foregroundStyle(scheme == .dark ? Color.pqGreenLight : Color.pqGreen) }
}

private extension View {
    func pqGreen() -> some View { modifier(Green()) }
}

private struct PQLabel: View {
    let text: String
    var green = false
    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 11, weight: .bold))
            .kerning(0.4)
            .foregroundStyle(green ? Color.pqGreen : Color.pqOrange)
            .widgetAccentable()
            .lineLimit(1)
    }
}

private struct Cross: View {
    var size: CGFloat = 20
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(Color.pqGreen)
            .frame(width: size, height: size)
            .overlay(Image(systemName: "plus").font(.system(size: size * 0.62, weight: .black)).foregroundStyle(.white))
            .widgetAccentable()
    }
}

private struct Avatar: View {
    let image: UIImage?
    let name: String
    var size: CGFloat = 28
    var body: some View {
        Group {
            if let image = image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                ZStack {
                    Color.pqOrange.opacity(0.25)
                    Text(String(name.prefix(1))).font(.system(size: size * 0.45, weight: .bold)).foregroundStyle(Color.pqOrange)
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(Circle().stroke(Color(uiColor: .systemBackground), lineWidth: 2))
    }
}

/// Shown instead of content: signed out, no network and nothing kept yet, or no commune chosen.
private struct Message: View {
    let entry: PolitiqueEntry
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            PQLabel(text: "POLITIQUE")
            Spacer(minLength: 0)
            Text(title).font(.system(size: 15, weight: .semibold)).lineLimit(3)
            Text(hint).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(PolitiqueShared.page(path))
    }
    private var title: String {
        switch entry.state {
        case .signedOut: return entry.fr ? "Connectez-vous dans l'app" : "Sign in to the app"
        case .offline: return entry.fr ? "Pas de connexion" : "No connection"
        case .ready: return entry.fr ? "Choisissez votre commune" : "Choose your commune"
        }
    }
    private var hint: String {
        switch entry.state {
        case .signedOut: return entry.fr ? "Ce widget affichera votre commune." : "This widget will show your commune."
        case .offline: return entry.fr ? "Le widget se mettra à jour tout seul." : "The widget updates by itself."
        case .ready: return entry.fr ? "Dans Paramètres, lieu de vote." : "In Settings, voting place."
        }
    }
    private var path: String { entry.state == .ready ? "/parametres#vote" : "/accueil" }
}

// MARK: - Timeline

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> PolitiqueEntry {
        PolitiqueEntry(date: Date(), state: .ready, data: WidgetStore.sample, photos: [:])
    }

    func getSnapshot(in context: Context, completion: @escaping (PolitiqueEntry) -> Void) {
        if context.isPreview {
            completion(placeholder(in: context))
            return
        }
        Task { completion(await WidgetStore.load()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PolitiqueEntry>) -> Void) {
        Task {
            let entry = await WidgetStore.load()
            // Every 30 minutes; iOS spaces it out further when the widget is rarely seen. The app
            // also asks for a refresh when it opens (PolitiqueShell.setDeviceToken).
            let next = Calendar.current.date(byAdding: .minute, value: entry.state == .ready ? 30 : 15, to: Date())!
            completion(Timeline(entries: [entry], policy: .after(next)))
        }
    }
}

// MARK: - Pharmacie de garde

struct PharmacyView: View {
    @Environment(\.widgetFamily) var family
    let entry: PolitiqueEntry

    var body: some View {
        if let data = entry.data, data.commune != nil {
            let list = data.pharmacies
            switch family {
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text(entry.fr ? "✚ De garde" : "✚ On duty").font(.system(size: 13, weight: .bold)).widgetAccentable()
                    if let p = list.first {
                        Text(pretty(p.name)).font(.system(size: 13)).lineLimit(1)
                        Text(Fmt.until(p.until, fr: entry.fr)).font(.system(size: 12)).foregroundStyle(.secondary).lineLimit(1)
                    } else {
                        Text(entry.fr ? "Liste pas encore publiée" : "List not out yet").font(.system(size: 13)).lineLimit(2)
                    }
                }
                .widgetURL(PolitiqueShared.page("/ma-commune/pharmacies"))
            case .accessoryInline:
                Text(list.first.map { "✚ " + pretty($0.name) } ?? (entry.fr ? "✚ Pharmacies de garde" : "✚ On-duty pharmacies"))
                    .widgetURL(PolitiqueShared.page("/ma-commune/pharmacies"))
            default:
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Cross()
                        PQLabel(text: entry.fr ? "De garde" : "On duty", green: true)
                    }
                    if let p = list.first {
                        Text(pretty(p.name)).font(.system(size: 16, weight: .bold)).lineLimit(2).minimumScaleFactor(0.8)
                        Text(zone(p) + " · " + Fmt.until(p.until, fr: entry.fr)).font(.system(size: 11.5)).foregroundStyle(.secondary).lineLimit(2)
                        Spacer(minLength: 0)
                        HStack {
                            if list.count > 1 {
                                Text(entry.fr ? "+\(list.count - 1) autres" : "+\(list.count - 1) more").font(.system(size: 11)).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 0)
                            if let phone = p.phone, let url = Fmt.tel(phone) {
                                Link(destination: url) {
                                    Text(entry.fr ? "Appeler" : "Call").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
                                        .padding(.horizontal, 10).padding(.vertical, 5)
                                        .background(Capsule().fill(Color.pqGreen))
                                }
                            }
                        }
                    } else {
                        Spacer(minLength: 0)
                        Text(entry.fr ? "La liste de la semaine n'est pas encore publiée." : "This week's list is not out yet.")
                            .font(.system(size: 13, weight: .medium)).lineLimit(4)
                        Spacer(minLength: 0)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .widgetURL(PolitiqueShared.page("/ma-commune/pharmacies"))
            }
        } else {
            Message(entry: entry)
        }
    }

    private func zone(_ p: WidgetData.Pharmacy) -> String {
        let z = p.zone.split(separator: "-").last.map { String($0).trimmingCharacters(in: .whitespaces) } ?? p.zone
        return z.capitalized
    }
}

/// "PHARMACIE STE FAMILLE" → "Pharmacie Ste Famille".
func pretty(_ name: String) -> String {
    name == name.uppercased() ? name.capitalized(with: Locale(identifier: "fr_FR")) : name
}

struct PharmacyWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "pharmacie", provider: Provider()) { entry in
            PharmacyView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Pharmacie de garde")
        .description("La pharmacie de garde de votre commune cette semaine, à appeler d'un geste.")
        .supportedFamilies([.systemSmall, .accessoryRectangular, .accessoryInline])
    }
}

// MARK: - Messages

struct MessagesView: View {
    @Environment(\.widgetFamily) var family
    let entry: PolitiqueEntry

    var body: some View {
        if let data = entry.data {
            let u = data.unread
            switch family {
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: 0) {
                        Text("\(u.messages)").font(.system(size: 22, weight: .heavy)).widgetAccentable()
                        Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 10))
                    }
                }
                .widgetURL(PolitiqueShared.page("/messages"))
            default:
                VStack(alignment: .leading, spacing: 0) {
                    PQLabel(text: "Messages")
                    Text("\(u.messages)").font(.system(size: 44, weight: .heavy)).minimumScaleFactor(0.6).padding(.top, 2)
                        .contentTransition(.numericText())
                    if u.senders.isEmpty {
                        Text(entry.fr ? "Rien de nouveau" : "Nothing new").font(.system(size: 12)).foregroundStyle(.secondary)
                    } else {
                        HStack(spacing: -9) {
                            ForEach(Array(u.senders.prefix(3).enumerated()), id: \.offset) { _, s in
                                Avatar(image: s.avatar.flatMap { entry.photos[$0] }, name: s.name)
                            }
                        }
                    }
                    Spacer(minLength: 0)
                    if let last = u.senders.first {
                        (Text(last.name).bold() + Text(" · " + Fmt.ago(last.at, fr: entry.fr)))
                            .font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                    } else if u.notifications > 0 {
                        Text(entry.fr ? "\(u.notifications) notifications" : "\(u.notifications) notifications")
                            .font(.system(size: 11)).foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .widgetURL(PolitiqueShared.page("/messages"))
            }
        } else {
            Message(entry: entry)
        }
    }
}

struct MessagesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "messages", provider: Provider()) { entry in
            MessagesView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Messages")
        .description("Vos messages non lus et qui vous a écrit.")
        .supportedFamilies([.systemSmall, .accessoryCircular])
    }
}

// MARK: - Ma commune

struct CommuneView: View {
    @Environment(\.widgetFamily) var family
    let entry: PolitiqueEntry

    var body: some View {
        if let data = entry.data, let commune = data.commune {
            VStack(alignment: .leading, spacing: family == .systemLarge ? 8 : 6) {
                HStack {
                    PQLabel(text: (entry.fr ? "Ma commune · " : "My commune · ") + commune.name)
                    Spacer()
                    Text(entry.date, style: .time).font(.system(size: 11)).foregroundStyle(.secondary)
                }
                alert(data)
                if family == .systemLarge {
                    large(data)
                } else {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 4) {
                            if let p = data.pharmacies.first {
                                HStack(spacing: 5) { Cross(size: 14); Text(entry.fr ? "De garde" : "On duty").font(.system(size: 11, weight: .bold)).pqGreen() }
                                Text(pretty(p.name)).font(.system(size: 13, weight: .semibold)).lineLimit(2)
                            }
                            if let r = data.reminder { reminder(r).padding(.top, 2) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        prices(data).frame(maxWidth: .infinity)
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .widgetURL(PolitiqueShared.page("/ma-commune"))
        } else {
            Message(entry: entry)
        }
    }

    @ViewBuilder private func alert(_ data: WidgetData) -> some View {
        if let a = data.alerts.first {
            let urgent = a.level != "info"
            Link(destination: PolitiqueShared.page(a.url)) {
                Text(a.emoji + " " + a.title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .lineLimit(2)
                    .foregroundStyle(urgent ? Color.pqOrange : .primary)
                    .padding(.horizontal, 9).padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Color.pqOrange.opacity(0.14)))
            }
        } else {
            HStack(spacing: 5) {
                Image(systemName: "checkmark.circle.fill")
                Text(entry.fr ? "Aucune alerte en cours" : "No alert right now")
            }
            .font(.system(size: 12.5, weight: .semibold))
            .pqGreen()
            .padding(.horizontal, 9).padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(Color.pqGreen.opacity(0.1)))
        }
    }

    private func prices(_ data: WidgetData) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(entry.fr ? "PRIX OFFICIELS" : "OFFICIAL PRICES").font(.system(size: 10, weight: .bold)).foregroundStyle(.secondary)
            ForEach(Array(data.prices.prefix(3).enumerated()), id: \.offset) { _, p in
                HStack {
                    Text(short(p)).font(.system(size: 12)).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(Fmt.fcfa(p.price)).font(.system(size: 12, weight: .bold)).monospacedDigit()
                }
            }
        }
    }

    private func short(_ p: WidgetData.Price) -> String {
        switch p.product {
        case "super": return "Super"
        case "gasoil": return "Gasoil"
        case "petrole": return entry.fr ? "Pétrole" : "Kerosene"
        case "butane_6": return entry.fr ? "Gaz 6 kg" : "Gas 6 kg"
        case "butane_12": return entry.fr ? "Gaz 12,5 kg" : "Gas 12.5 kg"
        default: return p.label
        }
    }

    private func reminder(_ r: WidgetData.Reminder) -> some View {
        Link(destination: PolitiqueShared.page(r.url)) {
            VStack(alignment: .leading, spacing: 0) {
                Text(r.label).font(.system(size: 12, weight: .semibold)).lineLimit(1)
                Text(days(r.days)).font(.system(size: 11)).foregroundStyle(r.days <= 30 ? Color.pqOrange : .secondary).lineLimit(1)
            }
        }
    }

    private func days(_ d: Int) -> String {
        if d < 0 { return entry.fr ? "expiré" : "expired" }
        if d == 0 { return entry.fr ? "expire aujourd'hui" : "expires today" }
        return entry.fr ? "expire dans \(d) jours" : "expires in \(d) days"
    }

    @ViewBuilder private func large(_ data: WidgetData) -> some View {
        Text(entry.fr ? "PHARMACIES DE GARDE" : "ON-DUTY PHARMACIES").font(.system(size: 11, weight: .bold)).pqGreen().padding(.top, 2)
        if data.pharmacies.isEmpty {
            Text(entry.fr ? "La liste de la semaine n'est pas encore publiée." : "This week's list is not out yet.").font(.system(size: 12)).foregroundStyle(.secondary)
        }
        ForEach(Array(data.pharmacies.prefix(2).enumerated()), id: \.offset) { _, p in
            HStack(spacing: 8) {
                Cross()
                VStack(alignment: .leading, spacing: 0) {
                    Text(pretty(p.name)).font(.system(size: 13, weight: .semibold)).lineLimit(1)
                    Text(p.phone ?? Fmt.until(p.until, fr: entry.fr)).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 4)
                if let phone = p.phone, let url = Fmt.tel(phone) {
                    Link(destination: url) {
                        Text(entry.fr ? "Appeler" : "Call").font(.system(size: 11.5, weight: .bold)).foregroundStyle(.white)
                            .padding(.horizontal, 10).padding(.vertical, 5).background(Capsule().fill(Color.pqGreen))
                    }
                }
            }
        }
        if let e = data.elus {
            Text(entry.fr ? "VOS ÉLUS" : "YOUR OFFICIALS").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.pqOrange).padding(.top, 4)
            Link(destination: PolitiqueShared.page(e.url)) {
                HStack(alignment: .top, spacing: 8) {
                    Avatar(image: e.avatar.flatMap { entry.photos[$0] }, name: e.name, size: 30)
                    VStack(alignment: .leading, spacing: 1) {
                        (Text(e.name).bold() + Text(" · " + Fmt.ago(e.at, fr: entry.fr)).foregroundColor(.secondary)).font(.system(size: 12.5)).lineLimit(1)
                        Text(e.text).font(.system(size: 12)).lineLimit(2)
                    }
                }
            }
        } else {
            prices(data).padding(.top, 4)
        }
        if let r = data.reminder {
            HStack { reminder(r); Spacer() }.padding(.top, 2)
        }
    }
}

struct CommuneWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "commune", provider: Provider()) { entry in
            CommuneView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Ma commune")
        .description("Alertes, pharmacies de garde, prix officiels, vos élus et vos échéances.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

// MARK: - Lock screen: alert above the clock, document deadline

struct AlertInlineView: View {
    let entry: PolitiqueEntry
    var body: some View {
        if let a = entry.data?.alerts.first {
            Text(a.emoji + " " + a.title).widgetURL(PolitiqueShared.page(a.url))
        } else if let c = entry.data?.commune {
            Text((entry.fr ? "✓ " : "✓ ") + c.name + (entry.fr ? " : aucune alerte" : ": no alert")).widgetURL(PolitiqueShared.page("/ma-commune"))
        } else {
            Text("POLITIQUE")
        }
    }
}

struct AlertWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "alerte", provider: Provider()) { entry in
            AlertInlineView(entry: entry).containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Alerte de ma commune")
        .description("L'alerte en cours dans votre commune, au-dessus de l'heure.")
        .supportedFamilies([.accessoryInline])
    }
}

struct DeadlineView: View {
    let entry: PolitiqueEntry
    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            if let r = entry.data?.reminder {
                VStack(spacing: 0) {
                    Text("\(max(r.days, 0))").font(.system(size: 20, weight: .heavy)).widgetAccentable()
                    Text(r.label.prefix(9)).font(.system(size: 8.5, weight: .semibold)).lineLimit(1)
                }
            } else {
                Image(systemName: "doc.text").font(.system(size: 20))
            }
        }
        .widgetURL(PolitiqueShared.page(entry.data?.reminder?.url ?? "/ma-commune#rappels"))
    }
}

struct DeadlineWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "echeance", provider: Provider()) { entry in
            DeadlineView(entry: entry).containerBackground(.clear, for: .widget)
        }
        .configurationDisplayName("Mes papiers")
        .description("Les jours avant l'expiration de votre prochain document.")
        .supportedFamilies([.accessoryCircular])
    }
}

// MARK: - Control Center and Action button (iOS 18)

struct OpenPublier: AppIntent {
    static var title: LocalizedStringResource = "Publier sur POLITIQUE"
    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(PolitiqueShared.page("/accueil?publier=1")))
    }
}

struct OpenMessages: AppIntent {
    static var title: LocalizedStringResource = "Messages POLITIQUE"
    func perform() async throws -> some IntentResult & OpensIntent {
        .result(opensIntent: OpenURLIntent(PolitiqueShared.page("/messages")))
    }
}

struct PublierControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.politiqueci.app.control.publier") {
            ControlWidgetButton(action: OpenPublier()) {
                SwiftUI.Label("Publier", systemImage: "square.and.pencil")
            }
        }
        .displayName("Publier sur POLITIQUE")
    }
}

struct MessagesControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.politiqueci.app.control.messages") {
            ControlWidgetButton(action: OpenMessages()) {
                SwiftUI.Label("Messages", systemImage: "bubble.left.and.bubble.right.fill")
            }
        }
        .displayName("Messages POLITIQUE")
    }
}

// MARK: - Bundle

@main
struct PolitiqueWidgetBundle: WidgetBundle {
    var body: some Widget {
        CommuneWidget()
        PharmacyWidget()
        MessagesWidget()
        AlertWidget()
        DeadlineWidget()
        PublierControl()
        MessagesControl()
    }
}
