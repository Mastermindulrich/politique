// The vehicle tax (vignette): reachable from search in both languages, figures from the DGI's
// official table, and its English twin keeps the same lists. Run:
// node --experimental-strip-types --import ./tests/alias-loader.mjs tests/demarche-vignette.test.mts
const { searchStatic } = await import("../lib/search-static.ts");
const { demarches } = await import("../lib/demarches.ts");
const { demarcheIn, DEMARCHES_EN } = await import("../lib/demarches-en.ts");
let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };

const d = demarches.find((x: { id: string }) => x.id === "vignette")!;
ok(d, "procedure exists");
ok(d.source.startsWith("https://www.dgi.gouv.ci/"), "sourced from the DGI");
ok(/13 500 à 250 000/.test(d.cost ?? "") && /3 500 à 12 000/.test(d.cost ?? ""), "official ranges");
ok(/centre des impôts/i.test(d.cost ?? ""), "exact amount from the tax office, no invented figure");
ok(d.mode === "office", "no online payment claimed");

const en = DEMARCHES_EN["vignette"];
ok(en, "English twin");
for (const k of ["pieces", "steps", "links"] as const) ok((d[k]?.length ?? 0) === (en[k]?.length ?? 0), `same number of ${k}`);
ok(demarcheIn(d, "en").title.startsWith("Paying your vehicle tax"), "English title shown in English");

for (const q of ["vignette", "vignette auto", "payer la vignette", "vignette automobile"]) {
  ok(searchStatic(q, "fr").services[0]?.href === "/demarches/vignette", `top hit for "${q}"`);
}
for (const q of ["taxe véhicule", "vignette moto"]) {
  const r = searchStatic(q, "fr");
  ok((r.services[0] ?? r.demarches[0])?.href === "/demarches/vignette", `first result for "${q}"`);
}
ok(searchStatic("vehicle tax", "en").services[0]?.href === "/demarches/vignette", "English search");
ok(searchStatic("carte grise", "fr").services[0]?.href === "/demarches/permis-carte-grise", "carte grise still first");

console.log(`demarche-vignette: ${passed} checks passed`);
