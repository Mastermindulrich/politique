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

/** This week's on-duty pharmacies, for one commune or all. */
export async function pharmaciesNow(supabase: SupabaseClient, communeId: number | null): Promise<Pharmacy[]> {
  const d = today();
  let q = supabase.from("pharmacies_garde").select("*").lte("starts_on", d).gte("ends_on", d);
  if (communeId) q = q.eq("commune_id", communeId);
  const { data } = await q.order("zone").order("name").limit(400);
  return (data ?? []) as Pharmacy[];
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
  const order = ["super", "gasoil", "petrole", "butane_6", "butane_12"];
  return out.sort((a, b) => (order.indexOf(a.product) + 1 || 99) - (order.indexOf(b.product) + 1 || 99));
}

/** Price history of the main products, for the trend on the prices page. */
export async function priceHistory(supabase: SupabaseClient): Promise<PriceNotice[]> {
  const { data } = await supabase.from("price_notices").select("*").order("valid_from", { ascending: true }).limit(400);
  return ((data ?? []) as PriceNotice[]).map((r) => ({ ...r, price_fcfa: Number(r.price_fcfa) }));
}

/** Open opportunities (no deadline or not past), for a commune and the whole country. */
export async function openOpportunities(supabase: SupabaseClient, opts: { communeId?: number | null; kind?: string | null; q?: string; limit?: number } = {}): Promise<Opportunity[]> {
  let q = supabase.from("opportunities").select("*").or(`deadline.is.null,deadline.gte.${today()}`);
  if (opts.communeId) q = q.or(`commune_id.is.null,commune_id.eq.${opts.communeId}`);
  if (opts.kind) q = q.eq("kind", opts.kind);
  if (opts.q) {
    const s = opts.q.replace(/[%,()]/g, "");
    q = q.or(`title.ilike.%${s}%,organisation.ilike.%${s}%,place.ilike.%${s}%`);
  }
  const { data } = await q.order("created_at", { ascending: false }).limit(opts.limit ?? 60);
  return (data ?? []) as Opportunity[];
}
