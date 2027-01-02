// Every procedure says the same thing in both languages: same number of documents, steps and links,
// and the same optional lines. A fact added to one language only would mislead the other readers. Run:
// node --experimental-strip-types --import ./tests/alias-loader.mjs tests/demarche-twins.test.mts
import { readFileSync } from "node:fs";
const { demarches } = await import("../lib/demarches.ts");
const { DEMARCHES_EN } = await import("../lib/demarches-en.ts");
let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };

for (const d of demarches) {
  const en = DEMARCHES_EN[d.id];
  ok(en, `${d.id}: English twin`);
  for (const k of ["pieces", "steps", "links"] as const) ok((d[k]?.length ?? 0) === (en[k]?.length ?? 0), `${d.id}: same number of ${k}`);
  for (const k of ["cost", "delay", "where", "note"] as const) ok(!!d[k] === !!en[k], `${d.id}: ${k} in both languages`);
  const sums = (t?: string) => (t ?? "").replace(/[\s\u00a0\u202f,](?=\d{3})/g, "").match(/\d{3,}/g)?.join() ?? "";
  ok(sums(d.cost) === sums(en.cost), `${d.id}: same amounts (${sums(d.cost)} / ${sums(en.cost)})`);
  ok(/^(1er|[1-9]|[12]\d|3[01]) \p{L}+ 20\d\d$/u.test(d.checked), `${d.id}: readable check date`);
}

// The CEI is dissolved: no page may send people to it as the office in charge.
const vote = demarches.find((d: { id: string }) => d.id === "carte-electeur")!;
ok(!/ouvert\w* par la CEI/.test(`${vote.summary} ${vote.where}`), "registration no longer opened by the CEI");
const page = readFileSync(new URL("../app/(app)/demarches/elections/page.tsx", import.meta.url), "utf8");
ok(/projet de Code électoral/.test(page) && /draft Electoral Code/.test(page), "elections page names the draft law in both languages");

console.log(`demarche-twins: ${passed} checks passed`);
