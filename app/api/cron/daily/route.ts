import { timingSafeEqual } from "node:crypto";
import { readAll } from "@/lib/supabase/read-all";
import { endLiveCards } from "@/lib/live-activity";
import { LA_LIVE } from "@/lib/native-push";
import { NextResponse } from "next/server";
import { fetchPharmacyWeek } from "@/lib/pharmacy-import";
import { createServiceClient } from "@/lib/supabase/server";
import { runNotesScoring } from "@/lib/notes-run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Once a day (vercel.json, 07:00 Abidjan): document reminders, then this week's on-duty
 * pharmacies (Abidjan and the interior) when they are not loaded yet, then the Notes de contexte scores. Vercel sends "Authorization: Bearer CRON_SECRET".
 */
/** Live Activity tokens of lives that ended without a goodbye (phone lost, app killed): closed and forgotten. */
async function sweepLiveCards(svc: NonNullable<ReturnType<typeof createServiceClient>>) {
  const { data } = await readAll<{ endpoint: string }>((from, to) => svc.from("push_subscriptions").select("endpoint").like("endpoint", `${LA_LIVE}%`).order("id").range(from, to), { max: 20_000 });
  const ids = Array.from(new Set(data.map((r) => r.endpoint.slice(LA_LIVE.length).split("/")[0]).filter((x) => /^[0-9a-f-]{36}$/i.test(x))));
  if (!ids.length) return 0;
  const { data: on } = await svc.from("lives").select("id").in("id", ids).eq("status", "live");
  const live = new Set(((on ?? []) as { id: string }[]).map((l) => l.id));
  const over = ids.filter((id) => !live.has(id));
  for (const id of over) await endLiveCards(id);
  return over.length;
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET || "";
  const given = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(secret);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return new NextResponse("forbidden", { status: 403 });
  const svc = createServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "config" }, { status: 500 });
  const out: Record<string, unknown> = {};

  const reminders = await svc.rpc("send_document_reminders");
  out.reminders = reminders.error ? reminders.error.message : reminders.data;

  if (process.env.PHARMACY_AUTO_IMPORT !== "off") {
    out.pharmacies = await fetchPharmacyWeek({ onlyMissing: true }).catch((e: unknown) => ({ ok: false, error: String(e) }));
  }
  const purge = await svc.rpc("purge_web_vitals");
  out.vitals = purge.error ? purge.error.message : "purged";
  out.notes = await runNotesScoring({ force: true }).catch((e: unknown) => String(e));
  // @politique answers that the platform cut off mid-way stay "pending" forever otherwise.
  const stale = await svc
    .from("assistant_requests")
    .update({ status: "failed", detail: "timed out" })
    .eq("status", "pending")
    .lt("created_at", new Date(Date.now() - 3600_000).toISOString());
  out.assistant = stale.error ? stale.error.message : "swept";
  out.liveCards = await sweepLiveCards(svc).catch((e: unknown) => String(e));
  return NextResponse.json({ ok: true, ...out });
}
