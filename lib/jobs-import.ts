import { EDUCARRIERE, EMPLOI_CI, emploiCiPages, parseEducarriereList, parseEmploiCiList, sameOfferKey, type ImportedJob } from "@/lib/jobs-source";
import { createServiceClient } from "@/lib/supabase/server";

// Server-only: writes with the service key. Callers check who is asking (the daily job with its secret).

const UA = "Mozilla/5.0 (compatible; POLITIQUE/1.0; +https://www.politique-ci.com)";
/** Indexed offers not seen on their board for this long are closed. */
const STALE_DAYS = 21;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stores a batch of indexed offers: new ones are added, known ones refreshed, closed ones left closed. */
export async function storeJobs(jobs: ImportedJob[], source: { label: string; applyHow: string; trackSeen?: boolean }) {
  const svc = createServiceClient();
  if (!svc) return { ok: false as const, error: "config" };
  if (!jobs.length) return { ok: true as const, added: 0, seen: 0, duplicates: 0 };
  const now = new Date().toISOString();
  const ids = jobs.map((j) => j.external_id);
  const { data: known } = await svc.from("opportunities").select("external_id").in("external_id", ids);
  const have = new Set((known ?? []).map((r: { external_id: string }) => r.external_id));
  // A board we only read the first page of (Educarriere) can't say an offer is gone: those close by
  // their date, so they don't carry a "last seen" for the three-week rule.
  const seen = source.trackSeen === false ? null : now;
  // The same offer already open from another board is not added twice.
  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const { data: others } = await svc.from("opportunities").select("title, organisation")
    .eq("status", "open").not("external_id", "is", null).neq("source_label", source.label).gte("created_at", since);
  const dup = new Set((others ?? []).map((r: { title: string; organisation: string }) => sameOfferKey(r.title, r.organisation)));
  const fresh = jobs.filter((j) => !have.has(j.external_id) && !dup.has(sameOfferKey(j.title, j.organisation)));
  if (fresh.length) {
    const { error } = await svc.from("opportunities").insert(fresh.map((j) => ({ ...j, source_label: source.label, apply_how: source.applyHow, last_seen_at: seen })));
    if (error) return { ok: false as const, error: error.message };
  }
  // Known offers: still on the board. The date moves when the board republishes them; a member's or a
  // moderator's "closed" stays.
  for (const j of jobs.filter((x) => have.has(x.external_id))) {
    await svc.from("opportunities").update({ ...(seen ? { last_seen_at: seen } : {}), ...(j.deadline ? { deadline: j.deadline } : {}), title: j.title, organisation: j.organisation, description: j.description, contract: j.contract, education: j.education, experience: j.experience, place: j.place, commune_id: j.commune_id, areas: j.areas, published_on: j.published_on }).eq("external_id", j.external_id);
  }
  return { ok: true as const, added: fresh.length, seen: jobs.filter((j) => have.has(j.external_id)).length, duplicates: jobs.length - fresh.length - have.size };
}

/** Closes indexed offers their board no longer lists, and offers whose date has passed. */
export async function closeStaleJobs() {
  const svc = createServiceClient();
  if (!svc) return 0;
  const before = new Date(Date.now() - STALE_DAYS * 86_400_000).toISOString();
  const { data } = await svc.from("opportunities").update({ status: "closed", closed_reason: "N'apparaît plus sur le site source" })
    .eq("status", "open").not("external_id", "is", null).lt("last_seen_at", before).select("id");
  await svc.from("opportunities").update({ status: "closed", closed_reason: "Date limite dépassée" })
    .eq("status", "open").lt("deadline", new Date().toISOString().slice(0, 10));
  // Read-the-first-page boards without a date: an offer a month old is taken as filled.
  const month = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  await svc.from("opportunities").update({ status: "closed", closed_reason: "Offre publiée il y a plus d'un mois" })
    .eq("status", "open").eq("source_label", EDUCARRIERE.label).is("deadline", null).lt("published_on", month);
  return data?.length ?? 0;
}

/**
 * Firecrawl pages read in this run. Each costs a credit, so a run stops asking once it reaches
 * JOBS_FIRECRAWL_BUDGET (default 7 a run; a usual day costs 3 to 5).
 */
let paid = 0;
const budget = () => Number(process.env.JOBS_FIRECRAWL_BUDGET || 7);

/**
 * A board page. Asked directly first (free); a board that refuses our server (Emploi.ci answers 403 to
 * Vercel since 2026-12-08) is read through Firecrawl when FIRECRAWL_API_KEY is set. Firecrawl may serve
 * a copy up to 3 hours old: enough for a daily reading, and the same credit as a fresh one.
 */
export async function boardPage(url: string): Promise<{ html: string; via: "direct" | "firecrawl" }> {
  let status = 0;
  try {
    const res = await fetch(url, { headers: { "user-agent": UA, "accept-language": "fr" }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    status = res.status;
    if (res.ok) {
      const html = await res.text();
      // Cloudflare's "checking your browser" page comes with a 200 on some boards.
      if (!/cf-chl|challenge-platform|Just a moment\.\.\./i.test(html.slice(0, 4000))) return { html, via: "direct" };
      status = 403;
    }
  } catch { status = 0; }
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) throw new Error(`http ${status || "timeout"} (no FIRECRAWL_API_KEY)`);
  if (paid >= budget()) throw new Error(`http ${status}, Firecrawl budget reached (${paid})`);
  paid++;
  const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ url, formats: ["rawHtml"], onlyMainContent: false, maxAge: 3 * 3_600_000, blockAds: true }),
    signal: AbortSignal.timeout(60_000),
  });
  const body = (await res.json().catch(() => null)) as { success?: boolean; data?: { rawHtml?: string; metadata?: { statusCode?: number } }; error?: string } | null;
  const html = body?.data?.rawHtml;
  if (!res.ok || !html || (body?.data?.metadata?.statusCode ?? 200) >= 400) throw new Error(`firecrawl ${res.status} ${body?.error ?? body?.data?.metadata?.statusCode ?? ""}`.trim());
  return { html, via: "firecrawl" };
}

const emploiCiUrl = (n: number) => (n ? `${EMPLOI_CI.list}?page=${n}` : EMPLOI_CI.list);

/**
 * The daily reading of Emploi.ci, sparing with pages (each one may cost a Firecrawl credit):
 *  - from the first page on, newest first, until a page brings nothing new (at most 4);
 *  - then `turn` older pages that rotate with the day, so the whole list is seen within about 11 days
 *    and an offer the board took down closes after three weeks unseen.
 * The board asks robots to wait 10 seconds between pages.
 */
export async function importEmploiCi(opts: { newest?: number; turn?: number; day?: number } = {}) {
  const newest = opts.newest ?? 4;
  const turn = opts.turn ?? 2;
  const day = opts.day ?? Math.floor(Date.now() / 86_400_000);
  const svc = createServiceClient();
  if (!svc) return { ok: false as const, error: "config" };
  const vias = new Set<string>();
  const read: number[] = [];
  const jobs: ImportedJob[] = [];
  let total = 1;
  const known = async (list: ImportedJob[]) => {
    const { data } = await svc.from("opportunities").select("external_id").in("external_id", list.map((j) => j.external_id));
    return new Set((data ?? []).map((r: { external_id: string }) => r.external_id));
  };
  for (let n = 0; n < newest; n++) {
    if (n) await sleep(10_000);
    let got;
    try { got = await boardPage(emploiCiUrl(n)); } catch (e) { if (!n) return { ok: false as const, error: String(e) }; break; }
    vias.add(got.via);
    const list = parseEmploiCiList(got.html);
    if (!n) {
      total = emploiCiPages(got.html);
      if (list.length < 5) return { ok: false as const, error: `unreadable (${got.via})` };
    }
    jobs.push(...list);
    read.push(n);
    const have = await known(list);
    if (list.every((j) => have.has(j.external_id)) || n + 1 >= total) break;
  }
  const rest = Array.from({ length: Math.max(total - newest, 0) }, (_, i) => i + newest);
  const slice = turn && rest.length ? [...new Set(Array.from({ length: Math.min(turn, rest.length) }, (_, i) => rest[(day * turn + i) % rest.length]))] : [];
  for (const n of slice) {
    await sleep(10_000);
    try { const got = await boardPage(emploiCiUrl(n)); vias.add(got.via); jobs.push(...parseEmploiCiList(got.html)); read.push(n); } catch { /* read another day */ }
  }
  const unique = [...new Map(jobs.map((j) => [j.external_id, j])).values()];
  const stored = await storeJobs(unique, { label: EMPLOI_CI.label, applyHow: EMPLOI_CI.applyHow });
  if (!stored.ok) return stored;
  return { ok: true as const, pages: read, of: total, via: [...vias], added: stored.added, seen: stored.seen };
}

/** Educarriere: its first page holds the latest ~28 offers; read once a day it catches what came out. */
export async function importEducarriere() {
  let got;
  try { got = await boardPage(EDUCARRIERE.list); } catch (e) { return { ok: false as const, error: String(e) }; }
  const jobs = parseEducarriereList(got.html);
  if (jobs.length < 5) return { ok: false as const, error: `unreadable (${got.via})` };
  const stored = await storeJobs(jobs, { label: EDUCARRIERE.label, applyHow: EDUCARRIERE.applyHow, trackSeen: false });
  if (!stored.ok) return stored;
  return { ok: true as const, via: got.via, read: jobs.length, added: stored.added, duplicates: stored.duplicates };
}

/** Firecrawl credits this run used; a run starts from zero (a warm server keeps module state). */
export const firecrawlUsed = () => paid;
export const startRun = () => { paid = 0; };
