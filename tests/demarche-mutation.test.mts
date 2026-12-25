// Putting a used vehicle in your name (mutation de carte grise): figures from the Ministry of
// Transport's official table, reachable from search in both languages, English twin with the
// same lists, and "carte grise" alone still leads to the general licence/registration page. Run:
// node --experimental-strip-types --import ./tests/alias-loader.mjs tests/demarche-mutation.test.mts
const { searchStatic } = await import("../lib/search-static.ts");
const { demarches } = await import("../lib/demarches.ts");
const { demarcheIn, DEMARCHES_EN } = await import("../lib/demarches-en.ts");
let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };

const d = demarches.find((x: { id: string }) => x.id === "mutation-carte-grise")!;
ok(d, "procedure exists");
ok(d.theme === "transport", "listed with vehicles");
ok(d.source.startsWith("https://www.transports.gouv.ci/"), "sourced from the Ministry of Transport");
for (const f of ["10 000", "20 000", "25 000", "30 000", "100 F CFA de timbre"]) ok((d.cost ?? "").includes(f), `official fee ${f}`);
ok((d.cost ?? "").split(".")[0].includes("10 000 à 30 000"), "the list card (first sentence) shows the whole range, not the motorbike price alone");
ok(d.mode === "office", "no online procedure claimed");
ok(d.links?.every((l: { u: string }) => l.u.startsWith("https://")), "useful links are external (they open in a new tab)");
ok((d.pieces ?? []).some((p: string) => /cédé/.test(p)) && (d.pieces ?? []).some((p: string) => /cession légalisé/.test(p)), "the sale marks and the certified contract are asked");

const en = DEMARCHES_EN["mutation-carte-grise"];
ok(en, "English twin");
for (const k of ["pieces", "steps", "links"] as const) ok((d[k]?.length ?? 0) === (en[k]?.length ?? 0), `same number of ${k}`);
ok(demarcheIn(d, "en").title.startsWith("Putting a vehicle registration"), "English title shown in English");

for (const q of ["mutation", "mutation carte grise", "carte grise mutation"]) {
  ok(searchStatic(q, "fr").services[0]?.href === "/demarches/mutation-carte-grise", `top hit for "${q}"`);
}
for (const q of ["changer carte grise", "changement de propriétaire", "carte grise occasion"]) {
  const r = searchStatic(q, "fr");
  ok((r.services[0] ?? r.demarches[0])?.href === "/demarches/mutation-carte-grise", `first result for "${q}"`);
}
ok(searchStatic("vehicle registration transfer", "en").demarches[0]?.href === "/demarches/mutation-carte-grise", "English search");
ok(searchStatic("carte grise", "fr").services[0]?.href === "/demarches/permis-carte-grise", "carte grise alone still leads to the general page");

console.log(`demarche-mutation: ${passed} checks passed`);
