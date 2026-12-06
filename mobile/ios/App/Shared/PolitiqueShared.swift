import Foundation
import Security

/// Shared by the app and its extensions (widgets, share sheet): where the site is, and the device
/// token that lets native code act for the member signed in to the app (lib/app-token.ts on the
/// site). The token lives in a keychain group the app and its extensions share; the app writes it
/// after every launch (PolitiqueShell.setDeviceToken) and erases it on sign-out.
enum PolitiqueShared {
    static let site = URL(string: "https://www.politique-ci.com")!
    static let keychainGroup = "8MAGM65JVY.com.politiqueci.app.shared"
    private static let service = "com.politiqueci.app.device-token"
    private static let account = "member"

    private static func query(_ name: String = account) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: name,
            kSecAttrAccessGroup as String: keychainGroup,
        ]
    }

    /// The member's language on POLITIQUE ("fr" or "en"), sent with the token: the share sheet and
    /// the widgets speak it. Until the app has sent it (nobody signed in yet), they follow the phone
    /// as the app's first screen does: English when it is the phone's first language, else French.
    static func saveLang(_ lang: String) {
        SecItemDelete(query("lang") as CFDictionary)
        guard let data = lang.data(using: .utf8) else { return }
        var add = query("lang")
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static var french: Bool {
        var q = query("lang")
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return !phoneInEnglish }
        return String(data: data, encoding: .utf8) != "en"
    }

    static var phoneInEnglish: Bool {
        (Locale.preferredLanguages.first ?? "fr").lowercased().hasPrefix("en")
    }

    /// nil or empty erases it.
    static func saveToken(_ token: String?) {
        SecItemDelete(query() as CFDictionary)
        guard let token = token, !token.isEmpty, let data = token.data(using: .utf8) else { return }
        var add = query()
        add[kSecValueData as String] = data
        // Widgets refresh while the phone is locked. "This device only": the token never leaves
        // this iPhone in a backup or a transfer to another phone, which asks for its own.
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }

    static func token() -> String? {
        var q = query()
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    /// A page of the site, for a widget tap or a link.
    static func page(_ path: String) -> URL {
        URL(string: path, relativeTo: site)?.absoluteURL ?? site
    }

    static func request(_ path: String, method: String = "GET") -> URLRequest? {
        guard let token = token() else { return nil }
        var r = URLRequest(url: page(path), timeoutInterval: 15)
        r.httpMethod = method
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        r.setValue("PolitiqueApp/1.0", forHTTPHeaderField: "User-Agent")
        return r
    }
}
