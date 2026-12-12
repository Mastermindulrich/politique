import Intents
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "POLITIQUE" in another app's share sheet, as WhatsApp does it: a link, some text or up to four
/// photos go privately to one or more of the member's chats and groups (recent ones first, a
/// search, a few words of their own: app/api/app/send/route.ts), or become a post
/// (app/api/app/share/route.ts), without leaving that app.
///
/// iOS also lists the member's conversations as people at the top of its share sheet: the
/// notification extension donates every message received (conversation "conv-<id>"), and this
/// sheet donates every message sent. Tapping one opens this sheet with that conversation ticked.
/// Acts for the member signed in to the app, through the device token it shares with this extension.
@objc(ShareViewController)
class ShareViewController: UIViewController {
    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        model.close = { [weak self] posted in
            guard let self = self else { return }
            if posted {
                self.extensionContext?.completeRequest(returningItems: nil)
            } else {
                self.extensionContext?.cancelRequest(withError: NSError(domain: "politique.share", code: 0))
            }
        }
        // Opened from a person iOS suggested at the top of the share sheet.
        if let intent = extensionContext?.intent as? INSendMessageIntent, let id = intent.conversationIdentifier {
            model.preselect(id)
        }
        let host = UIHostingController(rootView: ShareSheet(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        Task {
            await model.load(extensionContext?.inputItems as? [NSExtensionItem] ?? [])
            await model.loadTargets()
        }
    }
}

/// A conversation or group the member may write in (/api/app/conversations).
struct ShareTarget: Identifiable, Decodable, Equatable {
    let id: String
    let name: String
    let avatar: String?
    let group: Bool
    let handle: String?
    let members: Int?
    let archived: Bool?
}

@MainActor
final class ShareModel: ObservableObject {
    enum Mode { case chats, post }
    static let maxChats = 5

    @Published var mode: Mode = .chats
    @Published var targets: [ShareTarget] = []
    @Published var found: [ShareTarget]?
    @Published var loadingTargets = true
    @Published var query = "" { didSet { search() } }
    @Published var picked: [ShareTarget] = []
    @Published var note = ""
    @Published var text = ""
    @Published var photos: [UIImage] = []
    @Published var busy = false
    @Published var error: String?
    let signedIn = PolitiqueShared.token() != nil
    let fr = PolitiqueShared.french
    var close: (Bool) -> Void = { _ in }
    private var preselected: String?
    private var searching: Task<Void, Never>?

    /// "conv-<id>", as the notification extension and this sheet donate it.
    func preselect(_ conversation: String) {
        preselected = conversation.hasPrefix("conv-") ? String(conversation.dropFirst(5)) : conversation
    }

    var shown: [ShareTarget] {
        query.trimmingCharacters(in: .whitespaces).isEmpty ? targets.filter { $0.archived != true } : (found ?? [])
    }

    func toggle(_ t: ShareTarget) {
        if let i = picked.firstIndex(of: t) {
            picked.remove(at: i)
        } else if picked.count >= Self.maxChats {
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            error = fr ? "\(Self.maxChats) discussions au maximum à la fois." : "\(Self.maxChats) chats at most at once."
            return
        } else {
            picked.append(t)
        }
        error = nil
        UISelectionFeedbackGenerator().selectionChanged()
    }

    private func fetchTargets(_ q: String) async -> [ShareTarget]? {
        var path = "/api/app/conversations?limit=60"
        if !q.isEmpty, let e = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) { path += "&q=\(e)" }
        guard let req = PolitiqueShared.request(path) else { return nil }
        struct Answer: Decodable { let conversations: [ShareTarget] }
        guard let pair = try? await URLSession.shared.data(for: req), (pair.1 as? HTTPURLResponse)?.statusCode == 200,
              let answer = try? JSONDecoder().decode(Answer.self, from: pair.0) else { return nil }
        return answer.conversations
    }

    func loadTargets() async {
        guard signedIn else { return }
        targets = await fetchTargets("") ?? []
        loadingTargets = false
        if let id = preselected {
            if let t = targets.first(where: { $0.id == id }) {
                picked = [t]
            } else if let t = await fetchTargets("")?.first(where: { $0.id == id }) {
                picked = [t]
            }
        }
    }

    /// Typed names are looked up on the site (archived chats and older ones too), a moment after typing stops.
    private func search() {
        searching?.cancel()
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { found = nil; return }
        searching = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard !Task.isCancelled, let self = self else { return }
            let list = await self.fetchTargets(q)
            guard !Task.isCancelled else { return }
            self.found = list ?? []
        }
    }

    func load(_ items: [NSExtensionItem]) async {
        var parts: [String] = []
        for item in items {
            if let t = item.attributedContentText?.string, !t.isEmpty { parts.append(t) }
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                   let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL, url.scheme?.hasPrefix("http") == true {
                    parts.append(url.absoluteString)
                } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier), photos.count < 4 {
                    let raw = try? await provider.loadItem(forTypeIdentifier: UTType.image.identifier)
                    var image: UIImage?
                    if let url = raw as? URL, let data = try? Data(contentsOf: url) { image = UIImage(data: data) }
                    else if let data = raw as? Data { image = UIImage(data: data) }
                    else if let i = raw as? UIImage { image = i }
                    if let image = image { photos.append(image) }
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                          let t = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                    parts.append(t)
                }
            }
        }
        // The same link often comes twice (as text and as URL).
        var seen = Set<String>()
        text = parts.filter { seen.insert($0).inserted }.joined(separator: "\n")
    }

    /// One message in each chat picked: the member's words, then what was shared, and the photos.
    func send() async {
        guard !picked.isEmpty, var req = PolitiqueShared.request("/api/app/send", method: "POST") else { return }
        busy = true
        error = nil
        let boundary = "pq-" + UUID().uuidString
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
        }
        for t in picked { field("conversation", t.id) }
        let words = [note, text].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: "\n")
        field("text", String(words.prefix(4000)))
        appendPhotos(&body, boundary)
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)
        req.timeoutInterval = 60
        do {
            let (_, res) = try await URLSession.shared.upload(for: req, from: body)
            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
            busy = false
            if code == 200 {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                await donate(picked)
                close(true)
                return
            }
            error = code == 401 ? (fr ? "Ouvrez POLITIQUE pour vous reconnecter." : "Open POLITIQUE to sign in again.")
                : code == 403 ? (fr ? "Vous ne pouvez pas écrire dans cette discussion." : "You can't write in this chat.")
                : code == 429 ? (fr ? "Trop d'envois d'un coup. Réessayez dans une minute." : "Too many at once. Try again in a minute.")
                : (fr ? "Échec de l'envoi. Réessayez." : "Couldn't send. Try again.")
        } catch {
            busy = false
            self.error = fr ? "Pas de connexion. Réessayez." : "No connection. Try again."
        }
        UINotificationFeedbackGenerator().notificationOccurred(.error)
    }

    /// Tells iOS who the member writes to, so these chats come first among the people of the share sheet.
    private func donate(_ chats: [ShareTarget]) async {
        for t in chats {
            var face: INImage?
            if let a = t.avatar, let url = URL(string: a), let pair = try? await URLSession.shared.data(from: url) {
                face = INImage(imageData: pair.0)
            }
            let person = INPerson(
                personHandle: INPersonHandle(value: t.id, type: .unknown),
                nameComponents: nil, displayName: t.name, image: face,
                contactIdentifier: nil, customIdentifier: t.id
            )
            let intent = INSendMessageIntent(
                recipients: [person],
                outgoingMessageType: .outgoingMessageText,
                content: nil,
                speakableGroupName: t.group ? INSpeakableString(spokenPhrase: t.name) : nil,
                conversationIdentifier: "conv-\(t.id)",
                serviceName: nil,
                sender: nil,
                attachments: nil
            )
            if t.group { intent.setImage(face, forParameterNamed: \.speakableGroupName) }
            let interaction = INInteraction(intent: intent, response: nil)
            interaction.direction = .outgoing
            try? await interaction.donate()
        }
    }

    /// Re-encoded: no location or other hidden data leaves the phone; long side at most 2048.
    private func appendPhotos(_ body: inout Data, _ boundary: String) {
        for (i, photo) in photos.enumerated() {
            let small = Self.fit(photo, 2048)
            guard let jpeg = small.jpegData(compressionQuality: 0.9) else { continue }
            let w = "--\(boundary)\r\nContent-Disposition: form-data; name=\"w\(i)\"\r\n\r\n\(Int(small.size.width * small.scale))\r\n"
            let h = "--\(boundary)\r\nContent-Disposition: form-data; name=\"h\(i)\"\r\n\r\n\(Int(small.size.height * small.scale))\r\n"
            body.append((w + h).data(using: .utf8)!)
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"photo\(i).jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".data(using: .utf8)!)
            body.append(jpeg)
            body.append("\r\n".data(using: .utf8)!)
        }
    }

    func publish() async {
        guard var req = PolitiqueShared.request("/api/app/share", method: "POST") else { return }
        busy = true
        error = nil
        let boundary = "pq-" + UUID().uuidString
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        var body = Data()
        func field(_ name: String, _ value: String) {
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".data(using: .utf8)!)
        }
        field("text", String(text.prefix(1000)))
        appendPhotos(&body, boundary)
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)
        req.timeoutInterval = 60
        do {
            let (_, res) = try await URLSession.shared.upload(for: req, from: body)
            let code = (res as? HTTPURLResponse)?.statusCode ?? 0
            busy = false
            if code == 200 {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                close(true)
                return
            }
            error = code == 401 ? (fr ? "Ouvrez POLITIQUE pour vous reconnecter." : "Open POLITIQUE to sign in again.")
                : code == 403 ? (fr ? "Publication impossible pour le moment." : "Posting isn't possible right now.")
                : (fr ? "Échec de la publication. Réessayez." : "Couldn't post. Try again.")
        } catch {
            busy = false
            self.error = fr ? "Pas de connexion. Réessayez." : "No connection. Try again."
        }
        UINotificationFeedbackGenerator().notificationOccurred(.error)
    }

    private static func fit(_ image: UIImage, _ side: CGFloat) -> UIImage {
        let w = image.size.width * image.scale, h = image.size.height * image.scale
        let k = min(1, side / max(w, h))
        let size = CGSize(width: (w * k).rounded(), height: (h * k).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    }
}

struct ShareSheet: View {
    @ObservedObject var model: ShareModel
    @FocusState private var focused: Bool
    // The app's colours (lib/brand.ts): POLITIQUE green on its dark ink, like the app's sheets.
    private let green = Color(red: 10 / 255, green: 122 / 255, blue: 74 / 255)
    private let greenLight = Color(red: 60 / 255, green: 207 / 255, blue: 142 / 255)
    private let ink = Color(red: 22 / 255, green: 24 / 255, blue: 28 / 255)
    private let inkDeep = Color(red: 15 / 255, green: 17 / 255, blue: 19 / 255)

    private var canPost: Bool {
        !(model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && model.photos.isEmpty) && model.text.count <= 1000
    }

    var body: some View {
        ZStack {
            // The app's sheet background: dark ink with a soft green glow at the top.
            LinearGradient(colors: [inkDeep, ink], startPoint: .top, endPoint: .bottom).ignoresSafeArea()
            RadialGradient(colors: [green.opacity(0.45), .clear], center: .top, startRadius: 0, endRadius: 420).ignoresSafeArea()
            VStack(spacing: 0) {
                header
                if !model.signedIn { signedOut } else if model.mode == .chats { chats } else { composer }
            }
        }
        .preferredColorScheme(.dark)
        .tint(greenLight)
        .onChange(of: model.mode) { mode in focused = mode == .post }
    }

    // MARK: Send to chats (WhatsApp style)

    /// What is being shared, small: the photos and the first lines of text.
    private var sharedPreview: some View {
        HStack(spacing: 10) {
            if let first = model.photos.first {
                Image(uiImage: first).resizable().scaledToFill()
                    .frame(width: 44, height: 44)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(alignment: .bottomTrailing) {
                        if model.photos.count > 1 {
                            Text("+\(model.photos.count - 1)").font(.caption2.weight(.bold)).foregroundStyle(.white)
                                .padding(.horizontal, 4).background(.black.opacity(0.6), in: Capsule()).padding(2)
                        }
                    }
            } else {
                Image(systemName: "link").font(.system(size: 18, weight: .semibold)).foregroundStyle(greenLight)
                    .frame(width: 44, height: 44)
                    .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            Text(model.text.isEmpty ? (model.fr ? "Photo" : "Photo") : model.text)
                .font(.system(size: 14)).foregroundStyle(.white.opacity(0.8)).lineLimit(2)
            Spacer(minLength: 0)
        }
        .padding(10)
        .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    private func face(_ t: ShareTarget) -> some View {
        ZStack {
            Circle().fill(green.opacity(0.35))
            if t.group {
                Image(systemName: "person.2.fill").font(.system(size: 17)).foregroundStyle(greenLight)
            } else {
                Text(String(t.name.prefix(1)).uppercased()).font(.system(size: 18, weight: .bold)).foregroundStyle(greenLight)
            }
            if let a = t.avatar, let url = URL(string: a) {
                AsyncImage(url: url) { image in image.resizable().scaledToFill() } placeholder: { Color.clear }
                    .clipShape(Circle())
            }
        }
        .frame(width: 46, height: 46)
    }

    private func row(_ t: ShareTarget) -> some View {
        let on = model.picked.contains(t)
        let sub = t.group
            ? (model.fr ? "Groupe · \(t.members ?? 2) membres" : "Group · \(t.members ?? 2) members")
            : (t.handle.map { "@\($0)" } ?? "")
        return Button { model.toggle(t) } label: {
            HStack(spacing: 12) {
                face(t)
                VStack(alignment: .leading, spacing: 2) {
                    Text(t.name).font(.system(size: 16, weight: .semibold)).foregroundStyle(.white).lineLimit(1)
                    if !sub.isEmpty || t.archived == true {
                        Text(sub + (t.archived == true ? (model.fr ? " · Archivée" : " · Archived") : ""))
                            .font(.system(size: 13)).foregroundStyle(.white.opacity(0.55)).lineLimit(1)
                    }
                }
                Spacer()
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 24))
                    .foregroundStyle(on ? greenLight : .white.opacity(0.35))
            }
            .padding(.vertical, 7).padding(.horizontal, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var chats: some View {
        VStack(spacing: 0) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4) {
                    sharedPreview.padding(.bottom, 8)
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").foregroundStyle(.white.opacity(0.5))
                        TextField(model.fr ? "Rechercher une personne ou un groupe" : "Search a person or a group", text: $model.query)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .foregroundStyle(.white)
                    }
                    .padding(.horizontal, 14).frame(height: 44)
                    .background(.white.opacity(0.08), in: Capsule())
                    .padding(.bottom, 6)

                    if model.query.isEmpty {
                        // Posting stays one tap away, above the chats.
                        Button { model.mode = .post } label: {
                            HStack(spacing: 12) {
                                Image(systemName: "globe.europe.africa.fill").font(.system(size: 20)).foregroundStyle(.white)
                                    .frame(width: 46, height: 46).background(green, in: Circle())
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(model.fr ? "Publier sur mon fil" : "Post to my feed").font(.system(size: 16, weight: .semibold)).foregroundStyle(.white)
                                    Text(model.fr ? "Public, visible par tous" : "Public, everyone sees it").font(.system(size: 13)).foregroundStyle(.white.opacity(0.55))
                                }
                                Spacer()
                                Image(systemName: "chevron.right").foregroundStyle(.white.opacity(0.4))
                            }
                            .padding(.vertical, 7).padding(.horizontal, 4).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Text(model.fr ? "RÉCENTES" : "RECENT").font(.system(size: 12, weight: .bold)).tracking(0.8)
                            .foregroundStyle(.white.opacity(0.5)).padding(.top, 10).padding(.horizontal, 4)
                    }

                    if model.loadingTargets || (!model.query.isEmpty && model.found == nil) {
                        ProgressView().tint(.white).frame(maxWidth: .infinity).padding(.vertical, 24)
                    } else if model.shown.isEmpty {
                        Text(model.query.isEmpty
                             ? (model.fr ? "Aucune discussion pour le moment." : "No chats yet.")
                             : (model.fr ? "Aucune discussion trouvée." : "No chat found."))
                            .font(.system(size: 15)).foregroundStyle(.white.opacity(0.6)).padding(.vertical, 16).padding(.horizontal, 4)
                    } else {
                        ForEach(model.shown) { row($0) }
                    }
                }
                .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 12)
            }
            .scrollDismissesKeyboard(.interactively)

            if !model.picked.isEmpty { sendBar }
        }
    }

    /// Who it goes to, a few words of the member's own, and Send: as WhatsApp's bar.
    private var sendBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let e = model.error {
                Label(e, systemImage: "exclamationmark.circle").font(.footnote.weight(.medium)).foregroundStyle(Color(red: 1, green: 0.45, blue: 0.45))
            }
            Text((model.fr ? "À : " : "To: ") + model.picked.map { $0.name.split(separator: " ").first.map(String.init) ?? $0.name }.joined(separator: ", "))
                .font(.system(size: 13, weight: .semibold)).foregroundStyle(.white.opacity(0.6)).lineLimit(1)
            HStack(spacing: 10) {
                TextField(model.fr ? "Ajouter un message (facultatif)" : "Add a message (optional)", text: $model.note, axis: .vertical)
                    .lineLimit(1...4)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14).padding(.vertical, 11)
                    .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                Group {
                    if model.busy {
                        ProgressView().tint(.white)
                    } else {
                        Image(systemName: "paperplane.fill").font(.system(size: 18, weight: .semibold)).foregroundStyle(.white)
                    }
                }
                .frame(width: 46, height: 46)
                .background(green, in: Circle())
                .onTapGesture { if !model.busy { Task { await model.send() } } }
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(model.fr ? "Envoyer" : "Send")
            }
        }
        .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 12)
        .background(.ultraThinMaterial)
    }

    /// Glass capsule buttons around the logo, as at the top of the app's screens.
    private var header: some View {
        HStack {
            Button(model.mode == .post && model.signedIn ? (model.fr ? "Retour" : "Back") : (model.fr ? "Annuler" : "Cancel")) {
                if model.mode == .post && model.signedIn { model.mode = .chats } else { model.close(false) }
            }
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 16).frame(height: 40)
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().strokeBorder(.white.opacity(0.12)))
            Spacer()
            Text(model.signedIn && model.mode == .chats ? (model.fr ? "Envoyer à…" : "Send to…") : "POLITIQUE")
                .font(.system(size: 16, weight: .heavy)).tracking(model.signedIn && model.mode == .chats ? 0 : 1.5).foregroundStyle(.white)
            Spacer()
            if model.signedIn && model.mode == .post {
                Group {
                    if model.busy {
                        ProgressView().tint(.white).frame(width: 92, height: 40)
                    } else {
                        Button(model.fr ? "Publier" : "Post") { Task { await model.publish() } }
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 18).frame(height: 40)
                            .background(canPost ? green : green.opacity(0.4), in: Capsule())
                            .overlay(Capsule().strokeBorder(.white.opacity(0.18)))
                            .disabled(!canPost)
                    }
                }
            } else {
                Color.clear.frame(width: 92, height: 40)
            }
        }
        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 8)
    }

    private var composer: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                TextField(model.fr ? "Quoi de neuf dans votre commune ?" : "What's happening in your commune?", text: $model.text, axis: .vertical)
                    .font(.system(size: 18))
                    .foregroundStyle(.white)
                    .lineLimit(4...14)
                    .focused($focused)
                    .padding(14)
                    .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(.white.opacity(0.10)))
                if !model.photos.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(Array(model.photos.enumerated()), id: \.offset) { i, p in
                                Image(uiImage: p).resizable().scaledToFill()
                                    .frame(width: 120, height: 120)
                                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(.white.opacity(0.12)))
                                    .overlay(alignment: .topTrailing) {
                                        Button { model.photos.remove(at: i) } label: {
                                            Image(systemName: "xmark").font(.system(size: 12, weight: .bold)).foregroundStyle(.white)
                                                .frame(width: 28, height: 28)
                                                .background(.ultraThinMaterial, in: Circle())
                                        }
                                        .padding(6)
                                        .accessibilityLabel(model.fr ? "Retirer la photo" : "Remove photo")
                                    }
                            }
                        }
                    }
                }
                if let e = model.error {
                    Label(e, systemImage: "exclamationmark.circle").font(.footnote.weight(.medium)).foregroundStyle(Color(red: 1, green: 0.45, blue: 0.45))
                }
                HStack {
                    Label(model.fr ? "Public" : "Public", systemImage: "globe.europe.africa").font(.footnote.weight(.semibold)).foregroundStyle(greenLight)
                    Spacer()
                    Text("\(model.text.count)/1000").font(.caption.monospacedDigit()).foregroundStyle(model.text.count > 1000 ? .red : .white.opacity(0.5))
                }
            }
            .padding(16)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var signedOut: some View {
        VStack(spacing: 12) {
            Spacer()
            Image(systemName: "person.crop.circle.badge.exclamationmark").font(.system(size: 46)).foregroundStyle(greenLight)
            Text(model.fr ? "Connectez-vous d'abord dans l'app POLITIQUE." : "Sign in to the POLITIQUE app first.")
                .font(.headline).foregroundStyle(.white).multilineTextAlignment(.center)
            Spacer()
        }
        .padding(32)
    }
}
