import Capacitor
import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif
#if canImport(Translation)
import Translation
#endif
#if canImport(DeclaredAgeRange)
import DeclaredAgeRange
#endif

/// Apple features the page can use when this build and this iPhone have them (lib/apple.ts on the
/// site). Every method answers, never hangs: "unavailable" when the iPhone cannot, so the page
/// falls back to what it does on the web.
///   capabilities  what this iPhone can do right now
///   summarize     Apple's on-device model (Apple Intelligence, iOS 26): a short neutral summary
///   translate     Apple's on-device translation, only when the language pair is already installed
///   ageRange      Declared Age Range (iOS 26): 18 and over, under 18, or not shared
@objc(PolitiqueApplePlugin)
public class PolitiqueApplePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PolitiqueApplePlugin"
    public let jsName = "PolitiqueApple"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "capabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "summarize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "translate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ageRange", returnType: CAPPluginReturnPromise),
    ]

    @objc func capabilities(_ call: CAPPluginCall) {
        var ai = false
        var aiFrench = false
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *) {
            let model = SystemLanguageModel.default
            ai = model.isAvailable
            aiFrench = ai && model.supportedLanguages.contains { $0.languageCode?.identifier == "fr" }
        }
        #endif
        var ageRange = false
        #if canImport(DeclaredAgeRange)
        if #available(iOS 26.0, *) { ageRange = true }
        #endif
        var translate = false
        #if canImport(Translation)
        if #available(iOS 26.0, *) { translate = true }
        #endif
        var liveActivities = false
        if #available(iOS 17.2, *) { liveActivities = true }
        call.resolve(["ai": ai, "aiFrench": aiFrench, "translate": translate, "ageRange": ageRange, "liveActivities": liveActivities, "version": 2])
    }

    /// { text, lang: "fr" | "en", kind: "replies" | "post" } -> { text }
    @objc func summarize(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let fr = call.getString("lang") != "en"
        let replies = call.getString("kind") == "replies"
        guard !text.isEmpty else { return call.reject("empty") }
        #if canImport(FoundationModels)
        if #available(iOS 26.0, *), SystemLanguageModel.default.isAvailable {
            let instructions = fr
                ? (replies
                    ? "Tu résumes une discussion publique sur une plateforme citoyenne de Côte d'Ivoire. Écris en français, en 3 phrases au plus, de façon neutre : les principaux points de vue et ce sur quoi les gens sont d'accord ou non. Ne prends pas parti, n'invente rien, ne cite aucun nom."
                    : "Tu résumes une publication d'une plateforme citoyenne de Côte d'Ivoire. Écris en français, en 2 phrases au plus, de façon neutre et fidèle. N'ajoute rien qui ne soit pas dans le texte.")
                : (replies
                    ? "You summarize a public discussion on a civic platform in Côte d'Ivoire. Write in English, at most 3 sentences, neutrally: the main points of view and where people agree or disagree. Take no side, invent nothing, name nobody."
                    : "You summarize a post from a civic platform in Côte d'Ivoire. Write in English, at most 2 sentences, neutral and faithful. Add nothing that is not in the text.")
            // The on-device model reads about 4,000 tokens in all: keep the text well under that.
            let input = String(text.prefix(6000))
            Task {
                do {
                    let session = LanguageModelSession(instructions: instructions)
                    let answer = try await session.respond(to: input)
                    call.resolve(["text": answer.content])
                } catch {
                    call.reject("failed")
                }
            }
            return
        }
        #endif
        call.reject("unavailable")
    }

    /// { text, from: "fr", to: "en" } -> { text }. Only with the languages already on the iPhone:
    /// nothing is downloaded and no sheet is shown; otherwise the page uses the site's translation.
    @objc func translate(_ call: CAPPluginCall) {
        let text = call.getString("text") ?? ""
        let from = call.getString("from") ?? ""
        let to = call.getString("to") ?? ""
        guard !text.isEmpty, !from.isEmpty, !to.isEmpty, from != to else { return call.reject("invalid") }
        #if canImport(Translation)
        if #available(iOS 26.0, *) {
            Task {
                let source = Locale.Language(identifier: from)
                let target = Locale.Language(identifier: to)
                let status = await LanguageAvailability().status(from: source, to: target)
                guard status == .installed else { return call.reject("not_installed") }
                do {
                    let session = TranslationSession(installedSource: source, target: target)
                    let response = try await session.translate(String(text.prefix(5000)))
                    call.resolve(["text": response.targetText])
                } catch {
                    call.reject("failed")
                }
            }
            return
        }
        #endif
        call.reject("unavailable")
    }

    /// -> { status: "adult" | "teen" (16 or 17) | "under16" | "declined" | "unknown" | "unsupported" | "error" }
    /// Asks iOS where the person stands against 16 (the minimum age) and 18 (the age the protections
    /// end), without a birth date (Apple shows its own sheet). Builds before 1.0.2 asked about 18
    /// only and answered "minor": the site still understands it.
    @objc func ageRange(_ call: CAPPluginCall) {
        #if canImport(DeclaredAgeRange)
        if #available(iOS 26.0, *) {
            Task { @MainActor in
                guard let controller = self.bridge?.viewController else { return call.resolve(["status": "error"]) }
                do {
                    let response = try await AgeRangeService.shared.requestAgeRange(ageGates: 16, 18, in: controller)
                    switch response {
                    case .declinedSharing:
                        call.resolve(["status": "declined"])
                    case .sharing(let range):
                        if let low = range.lowerBound, low >= 18 {
                            call.resolve(["status": "adult"])
                        } else if let high = range.upperBound, high < 16 {
                            call.resolve(["status": "under16"])
                        } else if let high = range.upperBound, high < 18 {
                            call.resolve(["status": "teen"])
                        } else {
                            call.resolve(["status": "unknown"])
                        }
                    @unknown default:
                        call.resolve(["status": "unknown"])
                    }
                } catch {
                    call.resolve(["status": "error"])
                }
            }
            return
        }
        #endif
        call.resolve(["status": "unsupported"])
    }
}
