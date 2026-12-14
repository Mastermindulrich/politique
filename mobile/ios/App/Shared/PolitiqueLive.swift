#if canImport(ActivityKit)
import ActivityKit
import Foundation

/// "X est en direct" on the Lock Screen and in the Dynamic Island (PolitiqueWidgets/LiveActivity.swift).
/// Compiled into the app (it registers the push tokens: App/LiveActivities.swift) and the widgets
/// (they draw it). The server starts, updates and ends it by push (lib/live-activity.ts on the
/// site): the JSON keys below are the ones it sends, so a rename here must happen there too.
/// No Date fields: ActivityKit decodes dates as seconds since 2001, the server sends Unix seconds.
@available(iOS 16.1, *)
struct PolitiqueLiveAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        /// People watching, as last sent (0 = not known yet).
        var viewers: Int
        /// The live is over: the card says so until iOS removes it.
        var ended: Bool
    }

    var liveId: String
    /// The post that announces the live: its page is the room (/direct/<post>).
    var postId: String
    var host: String
    var handle: String
    var title: String
    /// Unix seconds when the live started (the timer counts from it).
    var started: Double

    var startDate: Date { Date(timeIntervalSince1970: started) }
    var url: URL { PolitiqueShared.page("/direct/\(postId)") }
}
#endif
