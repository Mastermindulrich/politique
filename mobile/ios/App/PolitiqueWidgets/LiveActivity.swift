import ActivityKit
import SwiftUI
import WidgetKit

/// "X est en direct" on the Lock Screen and in the Dynamic Island (Shared/PolitiqueLive.swift).
/// Started by the site when a followed account goes live; the timer runs by itself, the watching
/// count comes every two minutes at most, and the card says "Terminé" when the live ends.
struct LiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: PolitiqueLiveAttributes.self) { context in
            LiveLockScreen(attributes: context.attributes, state: context.state)
                .activityBackgroundTint(Color.black.opacity(0.82))
                .activitySystemActionForegroundColor(.white)
                .widgetURL(context.attributes.url)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    LiveBadge(ended: context.state.ended).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    LiveClock(attributes: context.attributes, state: context.state)
                        .font(.system(size: 15, weight: .semibold).monospacedDigit())
                        .padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(context.attributes.host)
                        .font(.system(size: 16, weight: .bold))
                        .lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        if !context.attributes.title.isEmpty {
                            Text(context.attributes.title)
                                .font(.system(size: 14))
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                        }
                        HStack {
                            Viewers(count: context.state.viewers)
                            Spacer()
                            if !context.state.ended {
                                Link(destination: context.attributes.url) {
                                    Text(liveText("Regarder", "Watch"))
                                        .font(.system(size: 14, weight: .bold))
                                        .padding(.horizontal, 14).padding(.vertical, 6)
                                        .background(Capsule().fill(Color.red))
                                        .foregroundStyle(.white)
                                }
                            }
                        }
                    }
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                LiveDot(ended: context.state.ended)
            } compactTrailing: {
                LiveClock(attributes: context.attributes, state: context.state)
                    .font(.system(size: 13, weight: .semibold).monospacedDigit())
                    .frame(maxWidth: 52)
            } minimal: {
                LiveDot(ended: context.state.ended)
            }
            .widgetURL(context.attributes.url)
            .keylineTint(.red)
        }
    }
}

private func liveText(_ fr: String, _ en: String) -> String { PolitiqueShared.french ? fr : en }

private struct LiveDot: View {
    let ended: Bool
    var body: some View {
        Circle()
            .fill(ended ? Color.gray : Color.red)
            .frame(width: 10, height: 10)
            .overlay(Circle().stroke(Color.red.opacity(ended ? 0 : 0.35), lineWidth: 4))
    }
}

private struct LiveBadge: View {
    let ended: Bool
    var body: some View {
        Text(ended ? liveText("TERMINÉ", "ENDED") : liveText("EN DIRECT", "LIVE"))
            .font(.system(size: 11, weight: .heavy))
            .padding(.horizontal, 7).padding(.vertical, 3)
            .background(Capsule().fill(ended ? Color.gray : Color.red))
            .foregroundStyle(.white)
    }
}

private struct LiveClock: View {
    let attributes: PolitiqueLiveAttributes
    let state: PolitiqueLiveAttributes.ContentState
    var body: some View {
        if state.ended {
            Text(liveText("Fin", "Over"))
        } else {
            Text(attributes.startDate, style: .timer).multilineTextAlignment(.trailing)
        }
    }
}

private struct Viewers: View {
    let count: Int
    var body: some View {
        if count > 0 {
            Label("\(count)", systemImage: "eye.fill")
                .font(.system(size: 13, weight: .semibold).monospacedDigit())
                .foregroundStyle(.secondary)
        }
    }
}

private struct LiveLockScreen: View {
    let attributes: PolitiqueLiveAttributes
    let state: PolitiqueLiveAttributes.ContentState
    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            ZStack {
                Circle().fill(Color.pqGreen)
                Text(String(attributes.host.prefix(1)).uppercased())
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(.white)
            }
            .frame(width: 44, height: 44)
            .overlay(Circle().stroke(state.ended ? Color.gray : Color.red, lineWidth: 2.5))
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    LiveBadge(ended: state.ended)
                    Text(attributes.host).font(.system(size: 15, weight: .bold)).foregroundStyle(.white).lineLimit(1)
                }
                Text(attributes.title.isEmpty ? "@\(attributes.handle)" : attributes.title)
                    .font(.system(size: 13.5))
                    .foregroundStyle(.white.opacity(0.75))
                    .lineLimit(2)
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 4) {
                LiveClock(attributes: attributes, state: state)
                    .font(.system(size: 15, weight: .semibold).monospacedDigit())
                    .foregroundStyle(.white)
                    .frame(maxWidth: 70, alignment: .trailing)
                Viewers(count: state.viewers)
            }
        }
        .padding(14)
    }
}

#if DEBUG
private let previewLive = PolitiqueLiveAttributes(liveId: "00000000-0000-0000-0000-000000000000", postId: "00000000-0000-0000-0000-000000000001", host: "Mairie de Cocody", handle: "mairie_cocody", title: "Conseil municipal en direct : budget 2027", started: Date().timeIntervalSince1970 - 754)

#Preview("En direct", as: .content, using: previewLive) {
    LiveActivityWidget()
} contentStates: {
    PolitiqueLiveAttributes.ContentState(viewers: 128, ended: false)
    PolitiqueLiveAttributes.ContentState(viewers: 342, ended: true)
}

#Preview("Île dynamique", as: .dynamicIsland(.expanded), using: previewLive) {
    LiveActivityWidget()
} contentStates: {
    PolitiqueLiveAttributes.ContentState(viewers: 128, ended: false)
}

#Preview("Île compacte", as: .dynamicIsland(.compact), using: previewLive) {
    LiveActivityWidget()
} contentStates: {
    PolitiqueLiveAttributes.ContentState(viewers: 128, ended: false)
}
#endif
