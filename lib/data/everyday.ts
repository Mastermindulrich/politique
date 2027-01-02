import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import type { CommuneAlert, Opportunity, Pharmacy, PriceNotice } from "@/lib/everyday";
import { dutyOver, zoneCommune } from "@/lib/everyday";
import { must } from "@/lib/must-read";

const today = () => new Date().toISOString().slice(0, 10);

/** Alerts still running for a commune, plus country-wide ones, newest first. */
export async function activeAlerts(supabase: SupabaseClient, communeId: number | null, limit = 10): Promise<CommuneAlert[]> {
  const now = new Date().toISOString();
  let q = supabase.from("commune_alerts").select("*").is("cancelled_at", null).lte("starts_at", now).or(`ends_at.is.null,ends_at.gt.${now}`).gte("starts_at", new Date(Date.now() - 14 * 86_400_000).toISOString());
  q = communeId ? q.or(`commune_id.is.null,commune_id.eq.${communeId}`) : q.is("commune_id", null);
  const { data } = must(await q.order("starts_at", { ascending: false }).limit(limit), "alerts");
  return (data ?? []) as CommuneAlert[];
}

type WeekKey = Pick<Pharmacy, "source_url" | "source_label" | "starts_on">;

/**
 * Keeps only the rows of the list in force now: of each list (Abidjan, interior) its newest week.
 * `weeks` must cover the whole list, never just the rows a filter matched (a commune or a search
 * word): on Saturday both last week's and the new week's rows are in the window, and a filter
 * that only matched last week's must give nothing, not pharmacies that are no longer on duty.
 */
export function keepNewestWeek<T extends WeekKey>(rows: T[], weeks: WeekKey[]): T[] {
  const newest = new Map<string, string>();
  for (const r of weeks) {
    const k = r.source_url ?? r.source_label;
    if ((newest.get(k) ?? "") < r.starts_on) newest.set(k, r.starts_on);
  }
  return rows.filter((r) => newest.get(r.source_url ?? r.source_label) === r.starts_on);
}

/** The rows that may be in force today: last week's still runs until Saturday 8 AM. */
function inWindow<Q extends { lte: (c: string, v: string) => Q; gte: (c: string, v: string) => Q }>(q: Q): Q {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  return q.lte("starts_on", today()).gte("ends_on", yesterday);
}

/** Which week of each list is the newest one (over the whole list). */
function pharmacyWeeks(supabase: SupabaseClient) {
  return inWindow(supabase.from("pharmacies_garde").select("source_url,source_label,starts_on")).order("starts_on", { ascending: false }).limit(1000);
}

/**
 * The on-duty pharmacies in force now, for one commune or all. A week's list runs Saturday 8 AM
 * to the next Saturday 8 AM but is published as "Saturday to Friday"; until the new list is in,
 * last week's stays for that Saturday. It is over at 8 AM: whoever shows these rows as "on duty"
 * must check dutyOver() first. Of each list (Abidjan, interior) only its newest week is kept.
 */
export async function pharmaciesNow(supabase: SupabaseClient, communeId: number | null): Promise<Pharmacy[]> {
  let q = inWindow(supabase.from("pharmacies_garde").select("*"));
  // Rows stored without a commune are placed again here: a town the list spelled in a way the
  // import did not know yet appears as soon as the code knows it, not the week after.
  if (communeId) q = q.or(`commune_id.eq.${communeId},commune_id.is.null`);
  // A commune with no pharmacy on duty this week must show none, not last week's.
  const [res, w] = await Promise.all([q.order("zone").order("name").limit(600), communeId ? pharmacyWeeks(supabase) : null]);
  const { data } = must(res, "pharmacies");
  if (w) must(w, "pharmacy weeks");
  const rows = ((data ?? []) as Pharmacy[])
    .map((r) => (r.commune_id ? r : { ...r, commune_id: zoneCommune(r.zone) }))
    .filter((r) => !communeId || r.commune_id === communeId);
  return keepNewestWeek(rows, (w?.data ?? rows) as WeekKey[]);
}

/**
 * On-duty pharmacies whose name or zone contains `like` (already stripped of PostgREST syntax),
 * for the search bar. Same rule as the pharmacies page: only the list in force now, so a search
 * on Saturday never offers last week's pharmacies as "on duty this week".
 */
export async function searchPharmacies(supabase: SupabaseClient, like: string, limit = 6) {
  const [res, w] = await Promise.all([
    inWindow(supabase.from("pharmacies_garde").select("id, name, zone, phone, commune_id, source_url, source_label, starts_on, ends_on"))
      .or(`name.ilike.%${like}%,zone.ilike.%${like}%`)
      .order("starts_on", { ascending: false })
      .limit(limit * 4),
    pharmacyWeeks(supabase),
  ]);
  const { data } = must(res, "pharmacy search");
  must(w, "pharmacy weeks");
  type Hit = WeekKey & { id: string; name: string; zone: string; phone: string | null; commune_id: number | null; ends_on: string };
  // Shown as "on duty this week": nothing is better than last week's names after Saturday 8 AM.
  return keepNewestWeek((data ?? []) as Hit[], (w.data ?? []) as WeekKey[]).filter((r) => !dutyOver(r.ends_on)).slice(0, limit);
}

/** Which communes have an on-duty pharmacy in force now (for "nearest town with one"). */
export async function pharmacyCommunes(supabase: SupabaseClient): Promise<Map<number, number>> {
  const all = await pharmaciesNow(supabase, null);
  const out = new Map<number, number>();
  for (const r of all) if (r.commune_id) out.set(r.commune_id, (out.get(r.commune_id) ?? 0) + 1);
  return out;
}

/** The latest official price of each product. */
export async function currentPrices(supabase: SupabaseClient): Promise<PriceNotice[]> {
  const { data } = must(await supabase.from("price_notices").select("*").lte("valid_from", today()).order("valid_from", { ascending: false }).limit(60), "prices");
  const seen = new Set<string>();
  const out: PriceNotice[] = [];
  for (const r of (data ?? []) as PriceNotice[]) {
    if (seen.has(r.product)) continue;
    seen.add(r.product);
    out.push({ ...r, price_fcfa: Number(r.price_fcfa) });
  }
  const order = ["super", "gasoil", "petrole", "butane_6", "butane_12", "butane_15", "butane_17", "butane_25", "butane_28"];
  return out.sort((a, b) => (order.indexOf(a.product) + 1 || 99) - (order.indexOf(b.product) + 1 || 99));
}

/** Price history of the main products, for the trend on the prices page. */
export async function priceHistory(supabase: SupabaseClient): Promise<PriceNotice[]> {
  const { data } = must(await supabase.from("price_notices").select("*").order("valid_from", { ascending: true }).limit(400), "price history");
  return ((data ?? []) as PriceNotice[]).map((r) => ({ ...r, price_fcfa: Number(r.price_fcfa) }));
}

export type JobFilters = { communeId?: number | null; kind?: string | null; q?: string; when?: "week" | null; limit?: number; offset?: number };
function jobsQuery(supabase: SupabaseClient, opts: JobFilters, count: boolean) {
  let q = supabase.from("opportunities").select("*", count ? { count: "exact" } : undefined).eq("status", "open").or(`deadline.is.null,deadline.gte.${today()}`);
  // A commune sees its own offers, the ones that list it among several towns, and country-wide ones.
  if (opts.communeId) q = q.or(`commune_id.eq.${opts.communeId},areas.cs.{${opts.communeId}},and(commune_id.is.null,areas.is.null)`);
  if (opts.kind) q = q.eq("kind", opts.kind);
  if (opts.when === "week") q = q.gte("published_on", new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10));
  if (opts.q) {
    const s = opts.q.replace(/[%,()]/g, "");
    q = q.or(`title.ilike.%${s}%,organisation.ilike.%${s}%,place.ilike.%${s}%,sector.ilike.%${s}%`);
  }
  const from = opts.offset ?? 0;
  // Offers posted here by verified employers come before indexed ones of the same day.
  return q.order("published_on", { ascending: false, nullsFirst: false }).order("in_app_apply", { ascending: false }).order("created_at", { ascending: false })
    .range(from, from + (opts.limit ?? 30) - 1);
}
/** Open opportunities (open, no deadline or not past), for a commune and the whole country, newest first. */
export async function openOpportunities(supabase: SupabaseClient, opts: JobFilters = {}): Promise<Opportunity[]> {
  const { data } = must(await jobsQuery(supabase, opts, false), "offers");
  return (data ?? []) as unknown as Opportunity[];
}
/** The same list with how many offers match in all (for "552 offres ouvertes" and "Voir plus"). */
export async function openOpportunitiesCounted(supabase: SupabaseClient, opts: JobFilters = {}): Promise<{ rows: Opportunity[]; total: number }> {
  const { data, count } = must(await jobsQuery(supabase, opts, true), "offers");
  const rows = (data ?? []) as unknown as Opportunity[];
  return { rows, total: count ?? rows.length };
}
export async function opportunityById(supabase: SupabaseClient, id: string): Promise<Opportunity | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const { data } = must(await supabase.from("opportunities").select("*").eq("id", id).maybeSingle(), "offer");
  return (data as unknown as Opportunity) ?? null;
}
