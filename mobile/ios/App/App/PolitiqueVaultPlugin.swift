import Capacitor
import Foundation
import Security

/// Keeps the member's sign-in in the iPhone's Keychain (window.Capacitor plugin "PolitiqueVault",
/// lib/session-backup.ts), the way native apps keep theirs.
///
/// The web view's cookies can be lost (iOS clears website data under storage pressure, a web view
/// reset, an app update gone wrong) and the member then found themselves on the join screen, signed
/// out for no reason. The page keeps its current refresh token here, and a page that wakes up with
/// no session uses it to sign the member back in, silently. Stored for this device only (never in
/// iCloud backups or on another iPhone), readable after the first unlock (a call answered on the
/// lock screen still finds it). Signing out erases it.
@objc(PolitiqueVaultPlugin)
public class PolitiqueVaultPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PolitiqueVaultPlugin"
    public let jsName = "PolitiqueVault"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    private static let service = "com.politiqueci.app.session"
    private static let allowed: Set<String> = ["session"]

    private func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: PolitiqueVaultPlugin.service, kSecAttrAccount as String: key]
    }

    @objc func get(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), PolitiqueVaultPlugin.allowed.contains(key) else { call.reject("bad key"); return }
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data, let value = String(data: data, encoding: .utf8) {
            call.resolve(["value": value])
        } else {
            call.resolve([:])
        }
    }

    @objc func set(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), PolitiqueVaultPlugin.allowed.contains(key),
              let value = call.getString("value"), !value.isEmpty, value.count < 4096 else { call.reject("bad value"); return }
        let data = Data(value.utf8)
        let attrs: [String: Any] = [kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query(key) as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            var add = query(key)
            add.merge(attrs) { $1 }
            status = SecItemAdd(add as CFDictionary, nil)
        }
        if status == errSecSuccess { call.resolve() } else { call.reject("keychain \(status)") }
    }

    @objc func clear(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), PolitiqueVaultPlugin.allowed.contains(key) else { call.reject("bad key"); return }
        SecItemDelete(query(key) as CFDictionary)
        call.resolve()
    }
}
