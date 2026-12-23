// The late-registration procedure (jugement supplétif): reachable from search in both languages,
// linked from "Déclarer une naissance", and its English twin keeps the same lists. Run:
// node --experimental-strip-types --import ./tests/alias-loader.mjs tests/demarche-jugement-suppletif.test.mts
const { searchStatic } = await import("../lib/search-static.ts");
const { demarches } = await import("../lib/demarches.ts");
const { demarcheIn, DEMARCHES_EN } = await import("../lib/demarches-en.ts");
let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };

const d = demarches.find((x: { id: string }) => x.id === "jugement-suppletif")!;
ok(d, "procedure exists");
ok(d.source.startsWith("https://servicepublic.gouv.ci/"), "sourced from the official portal");
ok(/greffe/i.test(d.cost ?? ""), "cost tells to check the current fee at the registry");

const en = DEMARCHES_EN["jugement-suppletif"];
ok(en, "English twin");
for (const k of ["pieces", "steps"] as const) ok((d[k]?.length ?? 0) === (en[k]?.length ?? 0), `same number of ${k}`);
ok(demarcheIn(d, "en").title.startsWith("Late birth registration"), "English title shown in English");

for (const q of ["jugement supplétif", "jugement suppletif", "naissance jamais déclarée", "supplétif"]) {
  ok(searchStatic(q, "fr").services[0]?.href === "/demarches/jugement-suppletif", `top hit for "${q}"`);
}
ok(searchStatic("late birth registration", "en").services[0]?.href === "/demarches/jugement-suppletif", "English search");
ok(searchStatic("acte de naissance", "fr").services[0]?.href === "/demarches/acte-naissance", "certificate extract still first");

const birth = demarches.find((x: { id: string }) => x.id === "declarer-naissance")!;
ok(/jugement supplétif/.test(birth.note ?? "") && /jugement supplétif/.test(DEMARCHES_EN["declarer-naissance"].note ?? ""), "birth page points to it");

console.log(`demarche-jugement-suppletif: ${passed} checks passed`);
