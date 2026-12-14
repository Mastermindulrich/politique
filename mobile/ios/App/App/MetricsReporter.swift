import Foundation
import MetricKit

/// Crash, hang and slow-launch reports from real iPhones (MetricKit), sent to the site once a day
/// at most (/api/app/diagnostics), where the health checks read them. They hold no personal data:
/// iOS gathers them itself (stack traces, durations), for people who share analytics with developers.
final class MetricsReporter: NSObject, MXMetricManagerSubscriber {
    static let shared = MetricsReporter()

    func start() {
        MXMetricManager.shared.add(self)
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for p in payloads { send(kind: "diagnostic", json: p.jsonRepresentation()) }
    }

    func didReceive(_ payloads: [MXMetricPayload]) {
        for p in payloads { send(kind: "metric", json: p.jsonRepresentation()) }
    }

    private func send(kind: String, json: Data) {
        // Sent without the member's token when signed out: the report says nothing about them.
        var r = PolitiqueShared.request("/api/app/diagnostics", method: "POST")
            ?? URLRequest(url: PolitiqueShared.page("/api/app/diagnostics"), timeoutInterval: 20)
        r.httpMethod = "POST"
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?"
        guard json.count < 400_000,
              let report = try? JSONSerialization.jsonObject(with: json),
              let body = try? JSONSerialization.data(withJSONObject: ["kind": kind, "version": version, "build": build, "report": report])
        else { return }
        r.httpBody = body
        URLSession.shared.dataTask(with: r).resume()
    }
}
