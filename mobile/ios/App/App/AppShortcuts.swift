import AppIntents
import Capacitor
import UIKit

/// Siri, Spotlight and the Shortcuts app: "Dis Siri, nouveau post POLITIQUE", "Mes messages
/// POLITIQUE"… Each one opens the app on its page, as a tapped politique-ci.com link would.

@available(iOS 16.0, *)
enum PolitiquePage {
    @MainActor
    static func open(_ path: String) {
        let url = PolitiqueShared.page(path)
        let scene = UIApplication.shared.connectedScenes.first { $0.activationState == .foregroundActive }
            ?? UIApplication.shared.connectedScenes.first
        // Opened from cold, the page has not loaded yet: the link waits for the web view.
        if let scene = scene, PolitiqueRouterState.webViewReady {
            SceneDelegate.openFromWidget(url, scene: scene)
        } else {
            PolitiqueRouterState.pending = url
        }
    }
}

/// Set by MainViewController once the web view has appeared.
enum PolitiqueRouterState {
    static var webViewReady = false
    static var pending: URL?
}

@available(iOS 16.0, *)
struct NewPostIntent: AppIntent {
    static var title: LocalizedStringResource = "Publier"
    static var description = IntentDescription("Écrire un nouveau post sur POLITIQUE.")
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        PolitiquePage.open("/accueil?publier=1")
        return .result()
    }
}

@available(iOS 16.0, *)
struct OpenMessagesIntent: AppIntent {
    static var title: LocalizedStringResource = "Mes messages"
    static var description = IntentDescription("Ouvrir vos conversations POLITIQUE.")
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        PolitiquePage.open("/messages")
        return .result()
    }
}

@available(iOS 16.0, *)
struct OpenCommuneIntent: AppIntent {
    static var title: LocalizedStringResource = "Ma commune"
    static var description = IntentDescription("Alertes, pharmacies de garde et élus de votre commune.")
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        PolitiquePage.open("/ma-commune")
        return .result()
    }
}

@available(iOS 16.0, *)
struct PharmacyIntent: AppIntent {
    static var title: LocalizedStringResource = "Pharmacies de garde"
    static var description = IntentDescription("Les pharmacies de garde de votre commune cette semaine.")
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        PolitiquePage.open("/ma-commune/pharmacies")
        return .result()
    }
}

@available(iOS 16.0, *)
struct DemarchesIntent: AppIntent {
    static var title: LocalizedStringResource = "Démarches"
    static var description = IntentDescription("Les démarches administratives pas à pas.")
    static var openAppWhenRun = true
    @MainActor func perform() async throws -> some IntentResult {
        PolitiquePage.open("/demarches")
        return .result()
    }
}

@available(iOS 16.0, *)
struct PolitiqueShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: NewPostIntent(), phrases: [
            "Publier sur \(.applicationName)",
            "Nouveau post \(.applicationName)",
            "Écrire sur \(.applicationName)",
        ], shortTitle: "Publier", systemImageName: "square.and.pencil")
        AppShortcut(intent: OpenMessagesIntent(), phrases: [
            "Mes messages \(.applicationName)",
            "Ouvrir mes messages \(.applicationName)",
        ], shortTitle: "Messages", systemImageName: "bubble.left.and.bubble.right")
        AppShortcut(intent: PharmacyIntent(), phrases: [
            "Pharmacie de garde \(.applicationName)",
            "Pharmacies de garde avec \(.applicationName)",
        ], shortTitle: "Pharmacie de garde", systemImageName: "cross.case")
        AppShortcut(intent: OpenCommuneIntent(), phrases: [
            "Ma commune \(.applicationName)",
            "Ouvrir ma commune dans \(.applicationName)",
        ], shortTitle: "Ma commune", systemImageName: "building.columns")
        AppShortcut(intent: DemarchesIntent(), phrases: [
            "Démarches \(.applicationName)",
        ], shortTitle: "Démarches", systemImageName: "doc.text")
    }
}
