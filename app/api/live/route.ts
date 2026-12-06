import { NextResponse } from "next/server";
import { LIVE_OPS, type LiveOps } from "@/lib/live-ops";

/**
 * The one address the phones use for everything a live needs (lib/live-api.ts): going live,
 * watching, "still here", comments, guests. Why an address and not server actions: see the top
 * of lib/live-server.ts (a live must survive a site update, and one slow request must not hold
 * the others back).
 *
 * Body: { op: "<name>", a: [arguments] }. Answer: { r: result }. Every function checks who is
 * asking and what it was sent by itself; nothing here is trusted because it arrived.
 */
export const dynamic = "force-dynamic";

/** Only our own pages may call: a request sent by another site (with the member's cookies) is refused. */
function sameSite(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return ["same-origin", null].includes(req.headers.get("sec-fetch-site"));
  try {
    const from = new URL(origin).host.toLowerCase();
    const hosts = [req.headers.get("x-forwarded-host"), req.headers.get("host"), process.env.SITE_URL ? new URL(process.env.SITE_URL).host : null];
    return hosts.some((h) => h && h.toLowerCase() === from);
  } catch {
    return false;
  }
}

const none = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  if (!sameSite(req)) return none(403);
  const text = await req.text();
  if (text.length > 200_000) return none(413);
  let op: unknown, a: unknown;
  try {
    ({ op, a } = JSON.parse(text) as { op?: unknown; a?: unknown });
  } catch {
    return none(400);
  }
  if (typeof op !== "string" || !Object.hasOwn(LIVE_OPS, op) || !Array.isArray(a) || a.length > 6) return none(400);
  const fn = LIVE_OPS[op as keyof LiveOps] as (...args: unknown[]) => Promise<unknown>;
  try {
    // JSON has no "undefined": an argument left out arrives as null.
    const r = await fn(...a.map((x) => (x === null ? undefined : x)));
    return NextResponse.json({ r: r ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    // "We could not tell": the phone gets no answer and asks again (it never takes this for "ended").
    console.error("live api", op, (e as Error)?.message);
    return none(503);
  }
}
