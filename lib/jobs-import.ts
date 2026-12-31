import { AEJ, aejUrl, EDUCARRIERE, educarrierePages, educarriereUrl, EMPLOI_CI, caughtUp, emploiCiCards, emploiCiPages, foldRepeats, MIN_CARDS, parseAejList, parseEducarriereList, parseEmploiCiList, sameOfferKey, type ImportedJob, type OpenAd } from "@/lib/jobs-source";
import { readAll } from "@/lib/supabase/read-all";
import { createServiceClient } from "@/lib/supabase/server";

// Server-only: writes with the service key. Callers check who is asking (the daily job with its secret).

const UA = "Mozilla/5.0 (compatible; POLITIQUE/1.0; +https://www.politique-ci.com)";
/** Indexed offers not seen on their board for this long are closed. */
const STALE_DAYS = 21;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Split for PostgREST: a thousand ids in one "in (...)" makes a URL too long. */
const chunks = <T,>(list: T[], size = 150) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Fields a board may change on an offer it republishes. */
const KEPT = ["title", "organisation", "description", "contract", "education", "experience", "place", "commune_id", "areas", "published_on", "deadline"] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Stores a batch of indexed offers: new ones are added, known ones refreshed, closed ones left closed. */
export async function storeJobs(jobs: ImportedJob[], source: { label: string; applyHow: string; trackSeen?: boolean }) {
  const svc = createServiceClient();
  if (!svc) return { ok: false as const, error: "config" };
  jobs = [...new Map(jobs.map((j) => [j.external_id, j])).values()];
  if (!jobs.length) return { ok: true as const, added: 0, seen: 0, duplicates: 0 };
  const now = new Date().toISOString();
  const known = new Map<string, Record<string, unknown>>();
  for (const part of chunks(jobs.map((j) => j.external_id))) {
    const { data, error } = await svc.from("opportunities").select(`external_id, ${KEPT.join(", ")}`).in("external_id", part);
    if (error) return { ok: false as const, error: error.message };
    for (const r of (data ?? []) as unknown as Record<string, unknown>[]) known.set(String(r.external_id), r);
  }
  const found = known.size;
  // A board we don't read whole every day can't say an offer is gone: those close by their date,
  // so they don't carry a "last seen" for the three-week rule.
  const seen = source.trackSeen === false ? null : now;
  // The same offer already open from another board is not added twice.
  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  // Read whole: Educarriere alone has ~930 open offers, and one request stops at 1,000 rows.
  const { data: others, error: othersError } = await readAll<{ title: string; organisation: string }>((from, to) => svc.from("opportunities").select("title, organisation")
    .eq("status", "open").not("external_id", "is", null).neq("source_label", source.label).gte("created_at", since).order("id").range(from, to));
  if (othersError) return { ok: false as const, error: othersError.message };
  const dup = new Set(others.map((r) => sameOfferKey(r.title, r.organisation)));
  const unknown = jobs.filter((j) => !known.has(j.external_id) && !dup.has(sameOfferKey(j.title, j.organisation)));
  // Nor is an ad its employer posted twice on this board (foldRepeats).
  let open: OpenAd[] = [];
  if (unknown.length) {
    const own = await readAll<OpenAd>((from, to) => svc.from("opportunities").select("external_id, title, organisation, description, place, contract, education, experience, published_on, deadline")
      .eq("status", "open").eq("source_label", source.label).not("external_id", "is", null).or(`deadline.is.null,deadline.gte.${now.slice(0, 10)}`).order("id").range(from, to));
    if (own.error) return { ok: false as const, error: own.error.message };
    open = own.data;
  }
  const { add: fresh, moved } = foldRepeats(unknown, open);
  for (const { from, to } of moved) {
    const { error } = await svc.from("opportunities").update({ ...to, last_seen_at: seen }).eq("external_id", from);
    if (error) return { ok: false as const, error: error.message };
    known.delete(from);
  }
  for (const part of chunks(fresh, 200)) {
    const { error } = await svc.from("opportunities").insert(part.map((j) => ({ ...j, source_label: source.label, apply_how: source.applyHow, last_seen_at: seen })));
    if (error) return { ok: false as const, error: error.message };
  }
  // Known offers: still on the board. Only what changed is written (a full board is ~1,000 offers a
  // day). The date moves when the board republishes them; a member's or a moderator's "closed" stays.
  let refreshed = moved.length;
  for (const j of jobs) {
    const was = known.get(j.external_id);
    if (!was) continue;
    const patch: Record<string, unknown> = {};
    for (const k of KEPT) {
      const v = (j as Record<string, unknown>)[k];
      if (k === "deadline" && !v) continue;
      if (!same(v, was[k])) patch[k] = v ?? null;
    }
    if (seen) patch.last_seen_at = seen;
    if (!Object.keys(patch).length) continue;
    await svc.from("opportunities").update(patch).eq("external_id", j.external_id);
    refreshed++;
  }
  return { ok: true as const, added: fresh.length, seen: found, refreshed, duplicates: jobs.length - fresh.length - moved.length - found };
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
  let why = "";
  try {
    // Educarriere's pages are ~350 KB from a slow server: give them time.
    const res = await fetch(url, { headers: { "user-agent": UA, "accept-language": "fr" }, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    status = res.status;
    if (res.ok) {
      const html = await res.text();
      // Cloudflare's "checking your browser" page comes with a 200 on some boards.
      if (!/cf-chl|challenge-platform|Just a moment\.\.\./i.test(html.slice(0, 4000))) return { html, via: "direct" };
      status = 403;
    }
  } catch (e) { status = 0; why = (e as Error)?.name || String(e); }
  const direct = `direct ${status || why || "failed"}`;
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) throw new Error(`${direct} (no FIRECRAWL_API_KEY)`);
  if (paid >= budget()) throw new Error(`${direct}, Firecrawl budget reached (${paid})`);
  paid++;
  const res = await fetch("https://api.firecrawl.dev/v2/scrape", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ url, formats: ["rawHtml"], onlyMainContent: false, maxAge: 3 * 3_600_000, blockAds: true }),
    signal: AbortSignal.timeout(90_000),
  }).catch((e) => { throw new Error(`${direct}, firecrawl ${(e as Error)?.name || e}`); });
  const body = (await res.json().catch(() => null)) as { success?: boolean; data?: { rawHtml?: string; metadata?: { statusCode?: number } }; error?: string } | null;
  const html = body?.data?.rawHtml;
  if (!res.ok || !html || (body?.data?.metadata?.statusCode ?? 200) >= 400) throw new Error(`${direct}, firecrawl ${res.status} ${body?.error ?? body?.data?.metadata?.statusCode ?? ""}`.trim());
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
      if (emploiCiCards(got.html) < MIN_CARDS) return { ok: false as const, error: `unreadable (${got.via})` };
    }
    jobs.push(...list);
    read.push(n);
    if (n + 1 >= total || caughtUp(list, await known(list))) break;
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

/** Educarriere: the whole list (~61 pages, ~970 open offers), newest first. */
export async function importEducarriere(opts: { deadline?: number } = {}) {
  return readWholeBoard({ label: EDUCARRIERE.label, applyHow: EDUCARRIERE.applyHow, url: educarriereUrl, parse: (html) => ({ jobs: parseEducarriereList(html), pages: educarrierePages(html) }), deadline: opts.deadline });
}

/** Agence Emploi Jeunes: the whole list (~18 pages of 12), read the same way. */
export async function importAej(opts: { deadline?: number } = {}) {
  return readWholeBoard({ label: AEJ.label, applyHow: AEJ.applyHow, url: aejUrl, parse: parseAejList, deadline: opts.deadline });
}

/**
 * A board that lists only open offers, each with its closing date (Educarriere, AEJ). Read directly
 * (free), the whole list is read every day, a second apart. When the board refuses our server, its pages
 * come through Firecrawl at a credit each: then the newest pages are read until one brings nothing new,
 * three pages at most (each board has its own run, so a day stays under ~10 credits). Pages stop being read past `deadline` (ms timestamp), so the run
 * stays inside the function's time limit; what was read is still stored.
 */
async function readWholeBoard(b: { label: string; applyHow: string; url: (n: number) => string; parse: (html: string) => { jobs: ImportedJob[]; pages: number }; deadline?: number }) {
  const deadline = b.deadline ?? Date.now() + 200_000;
  let got;
  try { got = await boardPage(b.url(1)); } catch (e) { return { ok: false as const, error: String(e) }; }
  const first = b.parse(got.html);
  if (first.jobs.length < 5) return { ok: false as const, error: `unreadable (${got.via})` };
  const total = Math.min(Math.max(first.pages, 1), 120);
  const jobs = [...first.jobs];
  const vias = new Set<string>([got.via]);
  let read = 1;
  const svc = createServiceClient();
  for (let n = 2; n <= total && Date.now() < deadline; n++) {
    await sleep(1_000);
    let page;
    try { page = await boardPage(b.url(n)); } catch { break; }
    vias.add(page.via);
    const list = b.parse(page.html).jobs;
    if (!list.length) break;
    jobs.push(...list);
    read = n;
    // Paid pages: stop once a page brings nothing we don't already have.
    if (page.via === "firecrawl" && svc) {
      if (paid >= Math.min(budget(), 3)) break;
      const { data } = await svc.from("opportunities").select("external_id").in("external_id", list.map((j) => j.external_id));
      if ((data?.length ?? 0) >= list.length) break;
    }
  }
  const stored = await storeJobs(jobs, { label: b.label, applyHow: b.applyHow, trackSeen: false });
  if (!stored.ok) return stored;
  return { ok: true as const, via: [...vias], pages: read, of: total, read: new Set(jobs.map((j) => j.external_id)).size, added: stored.added, refreshed: stored.refreshed, duplicates: stored.duplicates };
}

/** Firecrawl credits this run used; a run starts from zero (a warm server keeps module state). */
export const firecrawlUsed = () => paid;
export const startRun = () => { paid = 0; };
