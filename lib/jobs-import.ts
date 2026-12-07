import { EMPLOI_CI, emploiCiPages, parseEmploiCiList, type ImportedJob } from "@/lib/jobs-source";
import { createServiceClient } from "@/lib/supabase/server";

// Server-only: writes with the service key. Callers check who is asking (the daily job with its secret).

const UA = "Mozilla/5.0 (compatible; POLITIQUE/1.0; +https://www.politique-ci.com)";
/** Indexed offers not seen on their board for this long are closed. */
const STALE_DAYS = 21;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stores a batch of indexed offers: new ones are added, known ones refreshed, closed ones left closed. */
export async function storeJobs(jobs: ImportedJob[], source: { label: string; applyHow: string }) {
  const svc = createServiceClient();
  if (!svc) return { ok: false as const, error: "config" };
  if (!jobs.length) return { ok: true as const, added: 0, seen: 0 };
  const now = new Date().toISOString();
  const ids = jobs.map((j) => j.external_id);
  const { data: known } = await svc.from("opportunities").select("external_id").in("external_id", ids);
  const have = new Set((known ?? []).map((r: { external_id: string }) => r.external_id));
  const fresh = jobs.filter((j) => !have.has(j.external_id));
  if (fresh.length) {
    const { error } = await svc.from("opportunities").insert(fresh.map((j) => ({ ...j, source_label: source.label, apply_how: source.applyHow, last_seen_at: now })));
    if (error) return { ok: false as const, error: error.message };
  }
  // Known offers: still on the board. The date moves when the board republishes them; a member's or a
  // moderator's "closed" stays.
  for (const j of jobs.filter((x) => have.has(x.external_id))) {
    await svc.from("opportunities").update({ last_seen_at: now, title: j.title, organisation: j.organisation, description: j.description, contract: j.contract, education: j.education, experience: j.experience, place: j.place, commune_id: j.commune_id, areas: j.areas, published_on: j.published_on }).eq("external_id", j.external_id);
  }
  return { ok: true as const, added: fresh.length, seen: jobs.length - fresh.length };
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
  return data?.length ?? 0;
}

async function page(n: number) {
  const res = await fetch(n ? `${EMPLOI_CI.list}?page=${n}` : EMPLOI_CI.list, { headers: { "user-agent": UA, "accept-language": "fr" }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return res.text();
}

/**
 * The daily reading of Emploi.ci. The board asks robots to wait 10 seconds between pages, so one run
 * reads a few: the first two (what came out or was republished today) and a slice of the rest that
 * turns with the day, so the whole list is seen again every week or so.
 */
export async function importEmploiCi(opts: { pages?: number; day?: number } = {}) {
  const want = opts.pages ?? 5;
  const day = opts.day ?? Math.floor(Date.now() / 86_400_000);
  let first: string;
  try { first = await page(0); } catch (e) { return { ok: false as const, error: String(e) }; }
  const total = emploiCiPages(first);
  const jobs = parseEmploiCiList(first);
  if (jobs.length < 5) return { ok: false as const, error: "unreadable" };
  const rest = Array.from({ length: Math.max(total - 2, 0) }, (_, i) => i + 2);
  const turn = Math.max(want - 2, 0);
  const slice = turn && rest.length ? Array.from({ length: Math.min(turn, rest.length) }, (_, i) => rest[(day * turn + i) % rest.length]) : [];
  const read = [0];
  for (const n of [1, ...slice].filter((x) => x < total)) {
    await sleep(10_000);
    try { jobs.push(...parseEmploiCiList(await page(n))); read.push(n); } catch { /* a page that fails today is read another day */ }
  }
  const unique = [...new Map(jobs.map((j) => [j.external_id, j])).values()];
  const stored = await storeJobs(unique, { label: EMPLOI_CI.label, applyHow: EMPLOI_CI.applyHow });
  if (!stored.ok) return stored;
  return { ok: true as const, pages: read, of: total, added: stored.added, seen: stored.seen, closed: await closeStaleJobs() };
}
