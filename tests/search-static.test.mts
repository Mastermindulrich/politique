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
// Word forms (light stemming, as search engines do): the noun finds the page titled with the verb.
const { stem } = await import("../lib/search-static.ts");
ok(stem("legalisation") === stem("legaliser") && stem("legaliser") === "legalis", `legalis (${stem("legalisation")}, ${stem("legaliser")})`);
ok(stem("declaration") === stem("declarer"), "declar");
ok(stem("renouvellement") === stem("renouveler"), "renouvel");
ok(stem("carte") === "carte" && stem("cni") === "cni", "short words are never cut");
const top = (q: string) => { const x = searchStatic(q, "fr"); return x.services[0]?.href ?? x.demarches[0]?.href; };
ok(top("légalisation") === "/demarches/legalisation", `légalisation (${top("légalisation")})`);
ok(top("legalisation de signature") === "/demarches/legalisation", "légalisation de signature");
ok(top("certification de copie") === "/demarches/legalisation", `certification de copie (${top("certification de copie")})`);
ok(top("copie certifiée") === "/demarches/legalisation", `copie certifiée (${top("copie certifiée")})`);
ok(top("déclaration de naissance") === "/demarches/declarer-naissance", `déclaration de naissance (${top("déclaration de naissance")})`);
ok(searchStatic("passeport", "fr").missing === undefined, "a full match never says a word is missing");
// Nothing has every word: the closest results, and the word they miss.
const foncier = searchStatic("impôt foncier", "fr");
ok(foncier.missing === "foncier" && foncier.services.concat(foncier.demarches).some((h) => h.href === "/demarches/impots"), `impôt foncier -> impots without foncier (${foncier.missing})`);
ok(searchStatic("zzzqx wwwqk", "fr").missing === undefined, "gibberish stays empty");
ok(searchStatic("pharmacie de garde", "fr").missing === undefined, "small words are not counted");
console.log(`search-static: ${passed} checks passed`);
