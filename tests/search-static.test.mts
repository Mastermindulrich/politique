// Pure checks for the static part of the search bar. Run:
// node --experimental-strip-types --import ./tests/alias-loader.mjs tests/search-static.test.mts
const { searchStatic, communeInQuery } = await import("../lib/search-static.ts");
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
ok(searchStatic("Bouaké", "fr").communes[0]?.title === "Bouaké", "commune alone still finds the commune");
ok(!searchStatic("Bouaké", "fr").services.some((s) => s.href.includes("pharmacies?")), "commune alone is not a pharmacy search");
console.log(`search-static: ${passed} checks passed`);
