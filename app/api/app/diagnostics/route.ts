import { NextResponse, type NextRequest } from "next/server";
import { clientNetwork, withinLimits } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Crash, hang and launch reports that iOS gathers on members' iPhones (MetricKit, sent by
 * mobile/ios/App/App/MetricsReporter.swift about once a day). Nothing is stored: one summary
 * line goes to the server logs ("ios diagnostics ..."), where the twice-daily health checks read
 * it next to Xcode Organizer's crash list. No member data: iOS writes these reports itself.
 */
type Json = Record<string, unknown>;
const arr = (v: unknown) => (Array.isArray(v) ? (v as Json[]) : []);

function summarizeDiagnostics(kind: string, report: Json) {
  if (kind === "diagnostic") {
    const crashes = arr(report.crashDiagnostics);
    const kinds = crashes.slice(0, 5).map((c) => {
      const m = (c.diagnosticMetaData ?? {}) as Json;
      const ex = (m.exceptionType ?? "?") + "/" + (m.signal ?? "?");
      const reason = ((m.exceptionReason ?? {}) as Json).composedMessage ?? m.terminationReason ?? "";
      return `${ex}${reason ? ` ${String(reason).slice(0, 80)}` : ""}`;
    });
    return {
      crashes: crashes.length,
      hangs: arr(report.hangDiagnostics).length,
      cpu: arr(report.cpuExceptionDiagnostics).length,
      disk: arr(report.diskWriteExceptionDiagnostics).length,
      launches: arr(report.appLaunchDiagnostics).length,
      kinds,
    };
  }
  const launch = ((report.applicationLaunchMetrics ?? {}) as Json).histogrammedTimeToFirstDrawKey as Json | undefined;
  const exits = ((report.applicationExitMetrics ?? {}) as Json).backgroundExitData as Json | undefined;
  const hang = ((report.applicationResponsivenessMetrics ?? {}) as Json).histogrammedAppHangTime as Json | undefined;
  return { launch: launch ? "yes" : "no", hang: hang ? "yes" : "no", exits: exits ? Object.keys(exits).length : 0 };
}

export async function POST(req: NextRequest) {
  const text = await req.text();
  if (text.length > 450_000) return new NextResponse(null, { status: 413 });
  const net = await clientNetwork(req);
  if (!(await withinLimits(["app-diagnostics", net || "unknown", 30, 86_400]))) return new NextResponse(null, { status: 429 });
  let body: { kind?: unknown; version?: unknown; build?: unknown; report?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  // "null", a number or a list parse fine but are not a report.
  if (!body || typeof body !== "object" || Array.isArray(body)) return new NextResponse(null, { status: 400 });
  const kind = body.kind === "diagnostic" ? "diagnostic" : body.kind === "metric" ? "metric" : null;
  if (!kind || !body.report || typeof body.report !== "object") return new NextResponse(null, { status: 400 });
  const build = `${String(body.version ?? "?").slice(0, 12)} (${String(body.build ?? "?").slice(0, 8)})`;
  const summary = summarizeDiagnostics(kind, body.report as Json);
  // console.error for crashes and hangs, so the health checks' error filter catches them.
  if (kind === "diagnostic" && ((summary as { crashes: number }).crashes || (summary as { hangs: number }).hangs)) console.error("ios diagnostics", build, JSON.stringify(summary));
  else console.log("ios metrics", kind, build, JSON.stringify(summary));
  return NextResponse.json({ ok: true });
}
