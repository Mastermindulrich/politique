import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import sitemap from "@/app/sitemap";
import { site } from "@/lib/content";
import { INDEXNOW_ENDPOINT, indexNowBody } from "@/lib/indexnow";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Once a day (vercel.json): sends every page of the sitemap to IndexNow, so Bing picks up new
 * élus, job offers and pages without anyone submitting them by hand.
 * Vercel sends "Authorization: Bearer CRON_SECRET".
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET || "";
  const given = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(secret);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return new NextResponse("forbidden", { status: 403 });
  const body = indexNowBody(site.origin, (await sitemap()).map((e) => e.url));
  const res = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch((e: unknown) => ({ ok: false, status: 0, text: async () => String(e) }));
  const detail = res.ok ? "" : (await res.text()).slice(0, 300);
  return NextResponse.json({ ok: res.ok, status: res.status, sent: body.urlList.length, detail }, { status: res.ok ? 200 : 502 });
}
