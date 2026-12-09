// Pure checks for the static part of the search bar. Run:
// node --experimental-strip-types --import ./tests/alias-loader.mjs tests/search-static.test.mts
const { searchStatic, communeInQuery } = await import("../lib/search-static.ts");
const { demarches } = await import("../lib/demarches.ts");
const { demarcheIn } = await import("../lib/demarches-en.ts");
const demTitleEn = (id: string) => demarcheIn(demarches.find((d: { id: string }) => d.id === id)!, "en").title;
let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };

ok(communeInQuery("pharmacie de garde Bouaké")?.name === "Bouaké", "commune found");
ok(communeInQuery("pharmacie de garde bouake")?.rest === "pharmacie garde", `rest (${communeInQuery("pharmacie de garde bouake")?.rest})`);
ok(communeInQuery("pharmacie grand-bassam")?.name === "Grand-Bassam", "hyphenated name");
ok(communeInQuery("passeport") === null, "no commune");

const r = searchStatic("pharmacie de garde à San-Pédro", "fr");
ok(r.services[0]?.href.startsWith("/ma-commune/pharmacies?commune="), `pharmacy + commune goes first (${r.services[0]?.href})`);
ok(r.services[0]?.title === "Pharmacies de garde à San-Pédro", r.services[0]?.title);
ok(searchStatic("pharmacy Yamoussoukro", "en").services[0]?.title === "On-duty pharmacies in Yamoussoukro", "English");
ok(searchStatic("pharmacie", "fr").services[0]?.href === "/ma-commune/pharmacies", "plain pharmacy search");
ok(searchStatic("météo", "fr").services.some((s) => s.title === "Météo de ma commune"), "weather");
ok(searchStatic("Bouaké", "fr").place?.name === "Bouaké", "commune alone gets the commune's card");
ok(!searchStatic("Bouaké", "fr").communes.some((c) => c.title === "Bouaké"), "card commune not listed twice");
ok(searchStatic("grand bassam", "fr").place?.name === "Grand-Bassam", "card for a hyphenated name typed with a space");
ok(searchStatic("pharmacie bouaké", "fr").place === null, "commune + other words: no card");
ok(searchStatic("passeport", "fr").place === null, "no commune: no card");
ok(!searchStatic("Bouaké", "fr").services.some((s) => s.href.includes("pharmacies?")), "commune alone is not a pharmacy search");
const pass = searchStatic("passeport", "fr");
ok(pass.services[0]?.href === "/demarches/passeport", `passport procedure is the top hit (${pass.services[0]?.href})`);
ok(!pass.demarches.some((h) => h.href === "/demarches/passeport"), "top hit not listed twice");
ok(pass.services.some((h) => h.href === "/demarches/rappels"), "reminders still offered");
ok(searchStatic("carte d'identité", "fr").services[0]?.href === "/demarches/carte-identite", "ID card procedure first");
ok(searchStatic("passport", "en").services[0]?.title === demTitleEn("passeport"), "English title in English");
ok(searchStatic("pharmacie bouaké", "fr").services[0]?.href.includes("pharmacies?commune="), "pharmacy + commune still leads");
ok(searchStatic("concours", "fr").services[0]?.href === "/demarches/emplois", "no procedure named: services unchanged");
console.log(`search-static: ${passed} checks passed`);
