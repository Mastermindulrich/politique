import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// "POLITIQUE" in another app's share sheet: a link, some text or up to four photos become a post,
/// written in a native sheet and published without leaving that app (app/api/app/share/route.ts).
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
        let host = UIHostingController(rootView: ShareSheet(model: model))
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)
        Task { await model.load(extensionContext?.inputItems as? [NSExtensionItem] ?? []) }
    }
}

@MainActor
final class ShareModel: ObservableObject {
    @Published var text = ""
    @Published var photos: [UIImage] = []
    @Published var busy = false
    @Published var error: String?
    let signedIn = PolitiqueShared.token() != nil
    let fr = PolitiqueShared.french
    var close: (Bool) -> Void = { _ in }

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
        for (i, photo) in photos.enumerated() {
            // Re-encoded: no location or other hidden data leaves the phone; long side at most 2048.
            let small = Self.fit(photo, 2048)
            guard let jpeg = small.jpegData(compressionQuality: 0.9) else { continue }
            field("w\(i)", String(Int(small.size.width * small.scale)))
            field("h\(i)", String(Int(small.size.height * small.scale)))
            body.append("--\(boundary)\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"photo\(i).jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".data(using: .utf8)!)
            body.append(jpeg)
            body.append("\r\n".data(using: .utf8)!)
        }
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
                if model.signedIn { composer } else { signedOut }
            }
        }
        .preferredColorScheme(.dark)
        .tint(greenLight)
        .onAppear { focused = true }
    }

    /// Glass capsule buttons around the logo, as at the top of the app's screens.
    private var header: some View {
        HStack {
            Button(model.fr ? "Annuler" : "Cancel") { model.close(false) }
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 16).frame(height: 40)
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(Capsule().strokeBorder(.white.opacity(0.12)))
            Spacer()
            Text("POLITIQUE").font(.system(size: 16, weight: .heavy)).tracking(1.5).foregroundStyle(.white)
            Spacer()
            if model.signedIn {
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
