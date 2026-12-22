// Checks the sources behind the everyday services, as a reader would hit them:
// - every link cited by the démarches, the library, the job portals, the useful numbers
//   and the pharmacy lists still answers;
// - both weekly pharmacy lists are still readable by our parser, with a recent week.
// Run by .github/workflows/service-sources.yml every Monday (the development container
// cannot reach most .ci sites). Writes a Markdown report to $REPORT (or stdout).
// node --experimental-strip-types --import ./tests/alias-loader.mjs scripts/check-service-sources.mts
import { readFileSync, writeFileSync } from "node:fs";

const { PHARMACY_SOURCES, parsePharmacyList, OPPORTUNITY_PORTALS, USEFUL_NUMBERS } = await import("../lib/everyday.ts");
const { fetchSource } = await import("../lib/source-fetch.ts");

const UA = "Mozilla/5.0 (compatible; POLITIQUE source check; +https://www.politique-ci.com)";
const files = ["lib/demarches.ts", "lib/library.ts", "lib/everyday.ts"];
const urls = new Map<string, Set<string>>();
const add = (u: string, where: string) => { if (!urls.has(u)) urls.set(u, new Set()); urls.get(u)!.add(where); };
for (const f of files) {
  const text = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  for (const m of text.matchAll(/https:\/\/[^\s"'`)<>\]]+/g)) {
    const u = m[0].replace(/[.,;]+$/, "");
    if (/\$\{|google\.com\/maps|api\.met\.no\/?$/.test(u)) continue;
    add(u, f);
  }
}
for (const p of OPPORTUNITY_PORTALS) add(p.u, "job portals");
for (const n of USEFUL_NUMBERS) add(n.source, `number ${n.id}`);

// A link is only reported after three tries spread over ~10 s (see lib/source-fetch.ts): one slow
// minute on a .ci site is not a broken source. HEAD first (light), then GET for servers that refuse HEAD.
async function status(url: string): Promise<number | string> {
  const head = await fetchSource(url, { method: "HEAD", tries: 1, timeoutMs: 20_000, headers: { "user-agent": UA } });
  if (head.answered && head.response.ok) return head.response.status;
  const get = await fetchSource(url, { timeoutMs: 20_000, headers: { "user-agent": UA } });
  if (!get.answered) return get.status ?? get.error;
  await get.response.body?.cancel().catch(() => {});
  return get.response.status;
}

const dead: string[] = [], shaky: string[] = [];
const list = [...urls.keys()];
for (let i = 0; i < list.length; i += 8) {
  await Promise.all(list.slice(i, i + 8).map(async (u) => {
    const s = await status(u);
    const line = `- \`${s}\` ${u} (${[...urls.get(u)!].join(", ")})`;
    // Gone for good vs. refusing robots or slow (Facebook and some .ci sites do that).
    if (s === 404 || s === 410) dead.push(line);
    else if (typeof s !== "number" || s >= 400) shaky.push(line);
  }));
}

const lists: string[] = [];
let listBroken = false;
const today = new Date().toISOString().slice(0, 10);
const weekAgo = new Date(Date.now() - 9 * 86_400_000).toISOString().slice(0, 10);
for (const src of PHARMACY_SOURCES) {
  try {
    const got = await fetchSource(src.url, { headers: { "user-agent": UA } });
    if (!got.answered) { listBroken = true; lists.push(`- ❌ ${src.key}: ${got.error} (${got.tries} tries)`); continue; }
    const r = got.response;
    const parsed = r.ok ? parsePharmacyList(await r.text()) : null;
    if (!parsed) { listBroken = true; lists.push(`- ❌ ${src.key}: ${r.ok ? "page no longer readable (layout changed?)" : `HTTP ${r.status}`}`); continue; }
    const stale = parsed.ends_on < weekAgo;
    const thin = parsed.rows.length < 20;
    if (stale || thin) listBroken = true;
    lists.push(`- ${stale || thin ? "⚠️" : "✅"} ${src.key}: ${parsed.rows.length} pharmacies, week ${parsed.starts_on} → ${parsed.ends_on}${stale ? " (old week)" : ""}${thin ? " (too few rows)" : ""}`);
  } catch (e) {
    listBroken = true;
    lists.push(`- ❌ ${src.key}: ${(e as Error).message}`);
  }
}

const report = [
  `Checked ${today}: ${list.length} links, ${PHARMACY_SOURCES.length} pharmacy lists.`,
  "", "**Pharmacy lists**", ...lists,
  "", `**Links gone (404/410): ${dead.length}**`, ...(dead.length ? dead : ["- none"]),
  "", `**Links not answering right now (may be robots or a slow site): ${shaky.length}**`, ...(shaky.length ? shaky : ["- none"]),
].join("\n");
if (process.env.REPORT) writeFileSync(process.env.REPORT, report);
console.log(report);
process.exitCode = dead.length || listBroken ? 1 : 0;
