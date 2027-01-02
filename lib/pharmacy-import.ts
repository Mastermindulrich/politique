import { PHARMACY_SOURCES, dutyOver, parsePharmacyList, zoneCommune } from "@/lib/everyday";
import { createServiceClient } from "@/lib/supabase/server";

// Server-only: writes with the service key. Callers check who is asking
// (a moderator's action, or the daily job with its secret).

/** Replaces one week's rows of one list with a freshly read copy. Server-side only (service key). */
export async function storeWeek(list: NonNullable<ReturnType<typeof parsePharmacyList>>, source: { label: string; url: string | null }) {
  const svc = createServiceClient();
  if (!svc) return { ok: false as const, error: "config" };
  if (list.rows.length < 5) return { ok: false as const, error: "empty" };
  // Two lists can share a label (Abidjan and the interior come from the same site): the page
  // address tells them apart, so storing one never wipes the other.
  let old = svc.from("pharmacies_garde").delete().eq("starts_on", list.starts_on).eq("source_label", source.label);
  old = source.url ? old.eq("source_url", source.url) : old.is("source_url", null);
  await old;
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

type Source = (typeof PHARMACY_SOURCES)[number];

/** Reads one published weekly list and stores it. */
export async function fetchPharmacyList(source: Source) {
  const res = await fetch(source.url, { headers: { "user-agent": "Mozilla/5.0 (compatible; POLITIQUE/1.0; +https://www.politique-ci.com)" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return { ok: false as const, error: `http ${res.status}` };
  const list = parsePharmacyList(await res.text());
  if (!list) return { ok: false as const, error: "unreadable" };
  // The site is late (2 January 2027: still last week's list hours after the change). Storing that
  // list again would wipe its rows and write them back as if they were news.
  if (dutyOver(list.ends_on)) return { ok: false as const, error: `new week not out yet (${list.starts_on} → ${list.ends_on})` };
  return storeWeek(list, { label: source.label, url: source.url });
}

/**
 * Reads every weekly list (Abidjan, then the interior). With `onlyMissing`, a list that already
 * has rows for today is left alone, so the daily job costs nothing once the week is in.
 */
export async function fetchPharmacyWeek(opts: { onlyMissing?: boolean } = {}) {
  const svc = createServiceClient();
  const today = new Date().toISOString().slice(0, 10);
  const parts: string[] = [];
  let count = 0, week = "", failed = 0;
  for (const source of PHARMACY_SOURCES) {
    if (opts.onlyMissing && svc) {
      const { count: have } = await svc.from("pharmacies_garde").select("id", { count: "exact", head: true }).eq("source_url", source.url).lte("starts_on", today).gte("ends_on", today);
      if (have) { parts.push(`${source.key}: already ${have}`); continue; }
    }
    const r = await fetchPharmacyList(source).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    if (r.ok) { count += r.count; week = r.week; parts.push(`${source.key}: ${r.count}`); }
    else { failed++; parts.push(`${source.key}: ${r.error}`); }
  }
  if (failed === PHARMACY_SOURCES.length) return { ok: false as const, error: parts.join(", ") };
  return { ok: true as const, count, week: week || parts.join(", "), detail: parts.join(", ") };
}
