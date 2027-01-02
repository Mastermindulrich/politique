// Pure checks for the on-duty pharmacy lists: reading the interior list, which commune each
// town is, names, distances. Run:
// node --experimental-strip-types --import ./tests/alias-loader.mjs tests/pharmacies.test.mts
import { readFileSync } from "node:fs";
const { PHARMACY_SOURCES, dutyOver, parsePharmacyList, zoneCommune, pharmacyName, directionsHref } = await import("../lib/everyday.ts");
const { communeById } = await import("../lib/ci-geo.ts");
const { distanceKm, nearestCommunes } = await import("../lib/commune-coords.ts");

let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };
const eq = (a: unknown, b: unknown, m: string) => ok(a === b, `${m}: ${String(a)} !== ${String(b)}`);

// The interior list of 5 to 11 December 2026, as published.
const html = readFileSync(new URL("./fixtures/pharmacies-interieur.html", import.meta.url), "utf8");
const list = parsePharmacyList(html);
ok(list, "interior list is read");
eq(list!.starts_on, "2026-12-05", "week start");
eq(list!.ends_on, "2026-12-11", "week end");
ok(list!.rows.length > 70, `rows read (${list!.rows.length})`);
ok(!list!.rows.some((r) => /VILLE DE C/.test(r.zone)), "header row skipped");
ok(list!.rows.every((r) => r.phone && /^\d[\d ]{7,}$/.test(r.phone)), "every row has a phone number");

// Every town of the list is one of our 199 communes, except Bayota and Hiré (not among them).
const unknown = [...new Set(list!.rows.map((r) => r.zone))].filter((z) => zoneCommune(z) === null);
eq(unknown.join(","), "BAYOTA,HIRE", "towns with no commune");
const name = (z: string) => communeById.get(zoneCommune(z)!)?.name;
eq(name("SAN PEDRO"), "San-Pédro", "San-Pédro");
eq(name("SONGON + KM 17"), "Songon", "Songon + KM 17");
eq(name("KM 17 + SONGON"), "Songon", "KM 17 + Songon, the other way round");
eq(name("ALEPE + SONGON"), "Alépé", "the first commune named wins");
eq(name("COCODY - RIVIERA 2-4 + PALMERAIE + ANGRE DJOROGOBITE + BONOUMIN"), "Cocody", "Cocody with its districts");
eq(name("YOPOUGON - ABOBODOUME + LOCODJORO"), "Yopougon", "Yopougon, not Abobo");
eq(zoneCommune("KM 17"), null, "a place that is no commune");
eq(name("GRAND-BASSAM"), "Grand-Bassam", "Grand-Bassam");
eq(name("COCODY - II PLATEAUX"), "Cocody", "Abidjan zone");
eq(name("ZONE AKOUEDO + PALMERAIE EXTENSION + ABATTA"), "Cocody", "Akouédo is Cocody");
eq(name("ALEPE + MONTEZO + BROFODOUME"), "Alépé", "Alépé");

// Names.
eq(pharmacyName("PHARMACIE DE L'INDENIE"), "Pharmacie de l'Indenie", "small words and apostrophe");
eq(pharmacyName("PHARMACIE DES II PLATEAUX"), "Pharmacie des II Plateaux", "roman numerals");
eq(pharmacyName("Pharmacie Déjà Écrite"), "Pharmacie Déjà Écrite", "mixed case left alone");
ok(directionsHref({ name: "PHARMACIE EDEN", zone: "BONOUA" }).includes(encodeURIComponent("Pharmacie Eden, Bonoua, Côte d'Ivoire")), "directions query");

// Distances between commune centres.
const id = (n: string) => [...communeById.values()].find((c) => c.name === n)!.id;
const d = distanceKm(id("Bouaké"), id("Yamoussoukro"))!;
ok(d > 85 && d < 115, `Bouaké–Yamoussoukro ≈ 100 km (${d.toFixed(0)})`);
const near = nearestCommunes(id("Bingerville"), [id("Bouaké"), id("Cocody"), id("Grand-Bassam")], 2);
eq(near[0].id, id("Cocody"), "nearest to Bingerville is Cocody");
eq(near.length, 2, "max respected");
ok(nearestCommunes(id("Cocody"), [id("Cocody")]).length === 0, "a commune is not its own neighbour");

// A week ends on Saturday at 8 AM, not at midnight on the Friday it is published with.
const at = (s: string) => Date.parse(s);
eq(dutyOver("2027-01-01", at("2027-01-01T23:59:00Z")), false, "Friday night: still on duty");
eq(dutyOver("2027-01-01", at("2027-01-02T07:59:59Z")), false, "Saturday before 8 AM: still on duty");
eq(dutyOver("2027-01-01", at("2027-01-02T08:00:00Z")), true, "Saturday 8 AM: off duty");

// The site is late: last week's list is refused before anything is written.
const { fetchPharmacyList } = await import("../lib/pharmacy-import.ts");
const realFetch = globalThis.fetch;
let calls = 0;
globalThis.fetch = (async () => { calls++; return new Response(html); }) as typeof fetch;
const late = await fetchPharmacyList(PHARMACY_SOURCES[1]);
globalThis.fetch = realFetch;
ok(!late.ok && /not out yet/.test(late.error), `a past week is not stored again (${JSON.stringify(late)})`);
eq(calls, 1, "only the page was read, the database was not touched");

// The weekend is when people need it: the lists are looked for every hour until they are in.
const crons = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")).crons as { path: string; schedule: string }[];
ok(crons.some((c) => c.path.startsWith("/api/cron/pharmacies") && c.schedule === "30 8-23 * * 6"), "every hour on Saturday");
ok(crons.some((c) => c.path.startsWith("/api/cron/pharmacies") && c.schedule === "30 * * * 0"), "every hour on Sunday");

console.log(`pharmacies: ${passed} checks passed`);
