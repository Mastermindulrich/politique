import CryptoKit
import DeviceCheck
import Foundation

/// Apple App Attest, once per install and member: proves to the site that this is the genuine
/// POLITIQUE app on a real iPhone (not a script, an emulator or a modified copy). The key stays in
/// the Secure Enclave; Apple certifies it and the site checks Apple's certificate
/// (/api/app/attest, lib/app-attest.ts). Runs in the background after the app gets its device
/// token; nothing is shown and nothing is blocked when it cannot run (older iPhone, no network).
enum AppAttester {
    private static var running = false
    private static let lock = NSLock()

    static func runIfNeeded() {
        guard DCAppAttestService.shared.isSupported, let token = PolitiqueShared.token() else { return }
        // pq1.<member>.<expiry>.<signature>: one attestation per member on this iPhone.
        let parts = token.split(separator: ".")
        guard parts.count == 4 else { return }
        let done = "app-attest-done-\(parts[1])"
        let tried = "app-attest-tried-\(parts[1])"
        let defaults = UserDefaults.standard
        if defaults.bool(forKey: done) { return }
        // After a failure, once a day at most.
        if Date().timeIntervalSince1970 - defaults.double(forKey: tried) < 86_400 { return }
        lock.lock()
        if running { lock.unlock(); return }
        running = true
        lock.unlock()
        defaults.set(Date().timeIntervalSince1970, forKey: tried)

        let finish = { (ok: Bool) in
            if ok { defaults.set(true, forKey: done) }
            lock.lock()
            running = false
            lock.unlock()
        }
        guard let ask = PolitiqueShared.request("/api/app/attest") else { return finish(false) }
        URLSession.shared.dataTask(with: ask) { data, response, _ in
            guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let challenge = obj["challenge"] as? String else { return finish(false) }
            DCAppAttestService.shared.generateKey { keyId, _ in
                guard let keyId = keyId else { return finish(false) }
                let hash = Data(SHA256.hash(data: Data(challenge.utf8)))
                DCAppAttestService.shared.attestKey(keyId, clientDataHash: hash) { attestation, _ in
                    guard let attestation = attestation,
                          var post = PolitiqueShared.request("/api/app/attest", method: "POST") else { return finish(false) }
                    post.setValue("application/json", forHTTPHeaderField: "Content-Type")
                    post.httpBody = try? JSONSerialization.data(withJSONObject: [
                        "keyId": keyId,
                        "attestation": attestation.base64EncodedString(),
                        "challenge": challenge,
                    ])
                    URLSession.shared.dataTask(with: post) { _, response, _ in
                        finish((response as? HTTPURLResponse)?.statusCode == 200)
                    }.resume()
                }
            }
        }.resume()
    }
}
