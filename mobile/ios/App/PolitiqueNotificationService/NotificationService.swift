import Intents
import UserNotifications

/// Runs for each notification that carries a photo ("mutable-content", lib/native-push.ts on the
/// site), before iOS shows it:
///  - a message: shown as a Communication Notification, with the sender's round photo in place of
///    the app icon, the way Messages and WhatsApp show theirs (a group's name above in a group),
///    with "Répondre" and "Marquer comme lu";
///  - anything else with a photo (a post's photo, or the person's): the photo is attached.
/// A message also tells the site it has reached this phone, even with the app closed: the
/// sender's second tick (app/api/app/delivered, with the device token from the shared keychain).
/// Whatever fails (slow network, bad photo), the notification is shown as it came, in time.
class NotificationService: UNNotificationServiceExtension {
    private var deliver: ((UNNotificationContent) -> Void)?
    private var original: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        deliver = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        original = content
        let info = request.content.userInfo
        let type = info["type"] as? String ?? ""
        let sender = info["sender"] as? [String: Any]
        let image = info["image"] as? String

        if type == "message", let url = info["url"] as? String {
            Self.delivered(url)
        }

        Task {
            var result: UNNotificationContent = content
            let avatarURL = (sender?["avatar"] as? String).flatMap(URL.init(string:))
            let avatar = await Self.download(avatarURL)

            if type == "message" {
                // "Répondre" and "Marquer comme lu" (mobile/ios/App/App/NotificationActions.swift),
                // also when the site's payload did not name the category.
                content.categoryIdentifier = "message"
            }
            if let sender = sender, let id = sender["id"] as? String, let name = sender["name"] as? String,
               type == "message" {
                let person = INPerson(
                    personHandle: INPersonHandle(value: id, type: .unknown),
                    nameComponents: nil,
                    displayName: name,
                    image: avatar.map { INImage(imageData: $0) },
                    contactIdentifier: nil,
                    customIdentifier: id
                )
                // A group comes titled with the group and "Awa : text" (lib/push.ts): shown as a
                // group conversation, the group's name above, the sender's photo and name beside it.
                let first = name.split(separator: " ").first.map(String.init) ?? name
                let prefix = "\(first) : "
                let group = content.body.hasPrefix(prefix) && !content.title.isEmpty && content.title != name
                if group { content.body = String(content.body.dropFirst(prefix.count)) }
                let me = INPerson(
                    personHandle: INPersonHandle(value: "me", type: .unknown),
                    nameComponents: nil, displayName: nil, image: nil,
                    contactIdentifier: nil, customIdentifier: nil, isMe: true
                )
                let intent = INSendMessageIntent(
                    recipients: group ? [me, person] : nil,
                    outgoingMessageType: .outgoingMessageText,
                    content: content.body,
                    speakableGroupName: group ? INSpeakableString(spokenPhrase: content.title) : nil,
                    conversationIdentifier: content.threadIdentifier,
                    serviceName: nil,
                    sender: person,
                    attachments: nil
                )
                intent.setImage(avatar.map { INImage(imageData: $0) }, forParameterNamed: \.sender)
                let interaction = INInteraction(intent: intent, response: nil)
                interaction.direction = .incoming
                try? await interaction.donate()
                if let updated = try? content.updating(from: intent) { result = updated }
            } else {
                // The post's photo first, else the person's.
                let photoURL = image.flatMap(URL.init(string:))
                let data = photoURL != nil ? await Self.download(photoURL) : avatar
                if let data = data, let attachment = Self.attach(data) {
                    content.attachments = [attachment]
                }
                result = content
            }
            self.finish(result)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        if let original = original { finish(original) }
    }

    private func finish(_ content: UNNotificationContent) {
        guard let deliver = deliver else { return }
        self.deliver = nil
        deliver(content)
    }

    /// "/messages/<id>" → POST { conversation: id }. Fire and forget: the tick is a courtesy, the
    /// notification never waits for it.
    private static func delivered(_ url: String) {
        let parts = url.split(separator: "/")
        guard parts.count >= 2, parts[0] == "messages", parts[1].count == 36,
              var req = PolitiqueShared.request("/api/app/delivered", method: "POST") else { return }
        req.timeoutInterval = 8
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["conversation": String(parts[1])])
        URLSession.shared.dataTask(with: req).resume()
    }

    private static func download(_ url: URL?) async -> Data? {
        guard let url = url, url.scheme == "https" else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 8)
        req.cachePolicy = .returnCacheDataElseLoad
        guard let (data, res) = try? await URLSession.shared.data(for: req),
              (res as? HTTPURLResponse)?.statusCode == 200, data.count < 10_000_000 else { return nil }
        return data
    }

    private static func attach(_ data: Data) -> UNNotificationAttachment? {
        let ext: String
        if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { ext = "png" } else if data.starts(with: [0x52, 0x49, 0x46, 0x46]) { ext = "webp" } else { ext = "jpg" }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "." + ext)
        guard (try? data.write(to: file)) != nil else { return nil }
        return try? UNNotificationAttachment(identifier: "photo", url: file, options: nil)
    }
}
