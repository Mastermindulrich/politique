import { PHARMACY_SOURCE, parsePharmacyList, zoneCommune } from "@/lib/everyday";
import { createServiceClient } from "@/lib/supabase/server";

// Server-only: writes with the service key. Callers check who is asking
// (a moderator's action, or the weekly job with its secret).

/** Replaces one week's rows with a freshly read list. Server-side only (service key). */
export async function storeWeek(list: NonNullable<ReturnType<typeof parsePharmacyList>>, source: { label: string; url: string | null }) {
  const svc = createServiceClient();
  if (!svc) return { ok: false as const, error: "config" };
  if (list.rows.length < 5) return { ok: false as const, error: "empty" };
  await svc.from("pharmacies_garde").delete().eq("starts_on", list.starts_on).eq("source_label", source.label);
  const rows = list.rows.map((r) => ({
    zone: r.zone, name: r.name, phone: r.phone, commune_id: zoneCommune(r.zone),
    starts_on: list.starts_on, ends_on: list.ends_on, source_label: source.label, source_url: source.url,
  }));
  const { error } = await svc.from("pharmacies_garde").insert(rows);
  if (error) return { ok: false as const, error: error.message };
  // Keep a few weeks of history only.
  await svc.from("pharmacies_garde").delete().lt("ends_on", new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10));
  return { ok: true as const, count: rows.length, week: `${list.starts_on} → ${list.ends_on}` };
}

/** Reads this week's Abidjan list from the published page. */
export async function fetchPharmacyWeek() {
  const res = await fetch(PHARMACY_SOURCE.url, { headers: { "user-agent": "Mozilla/5.0 (compatible; POLITIQUE/1.0; +https://www.politique-ci.com)" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return { ok: false as const, error: `http ${res.status}` };
  const list = parsePharmacyList(await res.text());
  if (!list) return { ok: false as const, error: "unreadable" };
  return storeWeek(list, { label: PHARMACY_SOURCE.label, url: PHARMACY_SOURCE.url });
}

