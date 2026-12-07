import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import type { CommuneAlert, Opportunity, Pharmacy, PriceNotice } from "@/lib/everyday";

const today = () => new Date().toISOString().slice(0, 10);

/** Alerts still running for a commune, plus country-wide ones, newest first. */
export async function activeAlerts(supabase: SupabaseClient, communeId: number | null, limit = 10): Promise<CommuneAlert[]> {
  const now = new Date().toISOString();
  let q = supabase.from("commune_alerts").select("*").is("cancelled_at", null).lte("starts_at", now).or(`ends_at.is.null,ends_at.gt.${now}`).gte("starts_at", new Date(Date.now() - 14 * 86_400_000).toISOString());
  q = communeId ? q.or(`commune_id.is.null,commune_id.eq.${communeId}`) : q.is("commune_id", null);
  const { data } = await q.order("starts_at", { ascending: false }).limit(limit);
  return (data ?? []) as CommuneAlert[];
}

/**
 * The on-duty pharmacies in force now, for one commune or all. A week's list runs Saturday 8 AM
 * to the next Saturday 8 AM but is published as "Saturday to Friday"; until the new list is in,
 * last week's stays (it is still the one in force on Saturday morning, and the best there is
 * after). Of each list (Abidjan, interior) only its newest week is kept.
 */
export async function pharmaciesNow(supabase: SupabaseClient, communeId: number | null): Promise<Pharmacy[]> {
  const d = today();
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  let q = supabase.from("pharmacies_garde").select("*").lte("starts_on", d).gte("ends_on", yesterday);
  if (communeId) q = q.eq("commune_id", communeId);
  // The newest week of each list is decided over the whole list, not the commune's rows: a commune
  // with no pharmacy on duty this week must show none, not last week's.
  const weeks = communeId
    ? supabase.from("pharmacies_garde").select("source_url,source_label,starts_on").lte("starts_on", d).gte("ends_on", yesterday).order("starts_on", { ascending: false }).limit(600)
    : null;
  const [{ data }, w] = await Promise.all([q.order("zone").order("name").limit(600), weeks]);
  const rows = (data ?? []) as Pharmacy[];
  const newest = new Map<string, string>();
  for (const r of ((w?.data ?? rows) as Pick<Pharmacy, "source_url" | "source_label" | "starts_on">[])) {
    const k = r.source_url ?? r.source_label;
    if ((newest.get(k) ?? "") < r.starts_on) newest.set(k, r.starts_on);
  }
  return rows.filter((r) => newest.get(r.source_url ?? r.source_label) === r.starts_on);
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
  const { data } = await supabase.from("price_notices").select("*").lte("valid_from", today()).order("valid_from", { ascending: false }).limit(60);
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
  const { data } = await supabase.from("price_notices").select("*").order("valid_from", { ascending: true }).limit(400);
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
  const { data } = await jobsQuery(supabase, opts, false);
  return (data ?? []) as unknown as Opportunity[];
}
/** The same list with how many offers match in all (for "552 offres ouvertes" and "Voir plus"). */
export async function openOpportunitiesCounted(supabase: SupabaseClient, opts: JobFilters = {}): Promise<{ rows: Opportunity[]; total: number }> {
  const { data, count } = await jobsQuery(supabase, opts, true);
  const rows = (data ?? []) as unknown as Opportunity[];
  return { rows, total: count ?? rows.length };
}
export async function opportunityById(supabase: SupabaseClient, id: string): Promise<Opportunity | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const { data } = await supabase.from("opportunities").select("*").eq("id", id).maybeSingle();
  return (data as unknown as Opportunity) ?? null;
}
