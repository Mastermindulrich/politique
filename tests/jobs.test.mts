// Run: node --experimental-strip-types --import ./tests/alias-loader.mjs tests/jobs.test.mts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { caughtUp, emploiCiCards, MIN_CARDS, cleanExcerpt, isAbroad, educarrierePages, educarriereUrl, aejUrl, emploiCiPages, excerpt, foldRepeats, isTalentPool, kindFor, parseAejList, parseEducarriereList, parseEmploiCiList, placeFor, placeInText, sameOfferKey, splitTitle, tidyTitle } from "../lib/jobs-source.ts";
import { contactEmail, contactPhone, daysLeft, postedAgo } from "../lib/everyday.ts";

const html = readFileSync(new URL("./fixtures/emploici-list.html", import.meta.url), "utf8");
const jobs = parseEmploiCiList(html);
let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log(`ok - ${name}`); };

ok("reads featured and plain cards, leaves out offers that are only abroad", () => {
  assert.equal(jobs.length, 5);
  assert.ok(!jobs.some((j) => /Djibouti|Evreux/.test(j.title)));
  assert.ok(jobs.some((j) => j.title.startsWith("Chef de Projet Informatique Junior")));
});
ok("an offer keeps its id, link, employer and date", () => {
  const j = jobs.find((x) => x.external_id === "emploi.ci:1782593")!;
  assert.equal(j.title, "Chef de Ferme Avicole");
  assert.equal(j.organisation, "Kam Agri-Business");
  assert.equal(j.url, "https://www.emploi.ci/offre-emploi-cote-ivoire/chef-ferme-avicole-yamoussoukro-1782593");
  assert.equal(j.source_url, j.url);
  assert.equal(j.published_on, "2026-12-07");
  assert.equal(j.contract, "CDI & CDD");
  assert.match(j.education!, /^Bac\+3/);
});
ok("only a short excerpt is kept, never the whole ad", () => {
  for (const j of jobs) assert.ok(j.description.length <= 241, j.title);
});
ok("a pasted style sheet is not shown as the excerpt", () => {
  const j = jobs.find((x) => x.title.startsWith("Chauffeur Privé"))!;
  assert.ok(!/text-decoration|\{/.test(j.description), j.description);
  assert.equal(cleanExcerpt("<p>a { color: red; } tr th { border: 0; } Nous recrutons un chauffeur.</p>"), "Nous recrutons un chauffeur.");
});
ok("several towns become areas; Abidjan is its 13 communes", () => {
  const farm = jobs.find((x) => x.external_id === "emploi.ci:1782593")!;
  assert.equal(farm.commune_id, null);
  assert.equal(farm.areas!.length, 18);
  assert.equal(placeFor("Abidjan").areas!.length, 13);
  const one = placeFor("Bouaké");
  assert.ok(one.commune_id && !one.areas);
});
ok("unknown or abroad places are shown to the whole country", () => {
  assert.deepEqual(placeFor("International"), { place: "International", commune_id: null, areas: null });
  assert.deepEqual(placeFor(null), { place: null, commune_id: null, areas: null });
  assert.equal(placeFor("Abidjan - International").areas, null);
});
ok("an internship is one by its title or when nothing else is offered", () => {
  assert.equal(kindFor("Stagiaire Assistante Administrative", "Stage"), "stage");
  assert.equal(kindFor("Technicien", "CDI, CDD, Intérim, Stage, Freelance"), "emploi");
  assert.equal(kindFor("Assistant", "Stage & Alternance"), "stage");
  assert.equal(jobs.find((x) => x.title.startsWith("Stagiaire"))!.kind, "stage");
});
ok("the town leaves the title, and one commune of Abidjan files the offer there", () => {
  const abj = placeFor("Abidjan");
  assert.deepEqual(splitTitle("Comptable Senior - Abidjan", abj), { title: "Comptable Senior", ...abj });
  const yop = splitTitle("Superviseur Terrain - Yopougon", abj);
  assert.equal(yop.title, "Superviseur Terrain");
  assert.ok(yop.commune_id && yop.areas === null);
  const danga = splitTitle("Commercial Terrain H/F - Abidjan Cocody Danga", abj);
  assert.equal(danga.place, "Abidjan Cocody Danga");
  assert.ok(danga.commune_id);
  assert.equal(splitTitle("Commercial Management Trainee - Data Analyst", abj).title, "Commercial Management Trainee - Data Analyst");
  assert.equal(splitTitle("Technicien Fibre Optique (H/F) - Abidjan, Bouaké, Korhogo", placeFor("Abidjan - Bouaké - Korhogo")).areas!.length, 15);
});
ok("two-word towns written without hyphen or accent are found too", () => {
  const abj = placeFor("Abidjan");
  const bassam = splitTitle("Plombier - Grand Bassam", abj);
  assert.equal(bassam.commune_id, placeFor("Grand-Bassam").commune_id);
  assert.ok(bassam.commune_id && bassam.areas === null);
  const portBouet = placeFor("Port-Bouët").commune_id;
  assert.ok(portBouet);
  assert.equal(splitTitle("Commercial Immobilier - Port Bouet", abj).commune_id, portBouet);
  assert.equal(splitTitle("Commercial Immobilier - Abidjan Port Bouet", abj).commune_id, portBouet);
  assert.equal(splitTitle("Stagiaire en Logistique - Abidjan, Yopougon – Port-Bouët 2", abj).commune_id, placeFor("Yopougon").commune_id);
  assert.equal(splitTitle("Vendeur - Abidjan Cocody Marcory", abj).areas!.length, 13);
});
ok("a first page full of CV pools is still a page that was read", () => {
  const card = (id: number, desc: string) => `<div class="card card-job"><h3><a href="https://www.emploi.ci/offre-emploi-cote-ivoire/poste-${id}" title="">Développeur Java ${id}</a></h3><div class="card-job-description"><p>${desc}</p></div></div>`;
  const pools = Array.from({ length: 21 }, (_, i) => card(100 + i, "We are looking for Java profiles / CVs to share with our clients")).join("");
  const real = Array.from({ length: 4 }, (_, i) => card(200 + i, "Nous recrutons un développeur.")).join("");
  const page = pools + real;
  assert.equal(parseEmploiCiList(page).length, 4);
  assert.equal(emploiCiCards(page), 25);
  assert.ok(emploiCiCards("<html>Just a moment...</html>") < MIN_CARDS);
  assert.ok(emploiCiCards('<div class="card card-job">new layout</div>'.repeat(25)) < MIN_CARDS, "a changed layout is still reported");
});
ok("reading stops on a page we already have, not on one our filter emptied", () => {
  const list = Array.from({ length: 6 }, (_, i) => ({ external_id: `emploi.ci:${i}` }));
  const have = new Set(list.map((j) => j.external_id));
  assert.equal(caughtUp(list, have), true);
  assert.equal(caughtUp([...list, { external_id: "emploi.ci:99" }], have), false);
  assert.equal(caughtUp([], have), false);
  assert.equal(caughtUp(list.slice(0, 2), have), false);
});
ok("the pager tells how many pages there are", () => assert.equal(emploiCiPages(html), 23));
ok("excerpts are cut on a word", () => {
  const e = excerpt("mot ".repeat(100));
  assert.ok(e.length <= 241 && e.endsWith("…") && !e.endsWith(" …"));
  assert.equal(excerpt("Court."), "Court.");
});
ok("posted-ago and days left speak plainly", () => {
  const now = new Date("2026-12-07T15:00:00Z");
  assert.equal(postedAgo({ published_on: "2026-12-07", created_at: "" }, "fr", now), "Aujourd'hui");
  assert.equal(postedAgo({ published_on: "2026-12-06", created_at: "" }, "fr", now), "Hier");
  assert.equal(postedAgo({ published_on: "2026-12-03", created_at: "" }, "fr", now), "Il y a 4 jours");
  assert.equal(postedAgo({ published_on: null, created_at: "2026-11-20T10:00:00Z" }, "en", now), "2 weeks ago");
  assert.equal(daysLeft("2026-12-10", now), 3);
  assert.equal(daysLeft("2026-12-07", now), 0);
  assert.equal(daysLeft(null, now), null);
});
ok("a contact line gives a number to call or an address to write to", () => {
  assert.equal(contactPhone("RH : 07 08 09 10 11"), "+2250708091011");
  assert.equal(contactPhone("+225 27 22 40 00 00"), "+2252722400000");
  assert.equal(contactPhone("recrutement@exemple.ci"), null);
  assert.equal(contactEmail("Écrire à recrutement@exemple.ci avant le 15"), "recrutement@exemple.ci");
});

const edu = parseEducarriereList(readFileSync(new URL("./fixtures/educarriere-list.html", import.meta.url), "utf8"));
ok("Educarriere: every card read with id, link, employer, dates", () => {
  assert.equal(edu.length, 5);
  const j = edu.find((x) => x.external_id === "educarriere:159647")!;
  assert.equal(j.url, "https://emploi.educarriere.ci/offre-159647-operateur-unite-de-recyclage-d-huile-h-f.html");
  assert.equal(j.title, "Opérateur unité de recyclage d'huile (H/F)");
  assert.equal(j.organisation, "Tropica Industries SARL");
  assert.equal(j.contract, "CDD");
  assert.equal(j.published_on, "2026-12-09");
  assert.equal(j.deadline, "2026-12-26");
  assert.equal(j.kind, "emploi");
});
ok("Educarriere: internships, places as communes, our own short line", () => {
  assert.equal(edu.filter((j) => j.kind === "stage").length, 1);
  const cocody = placeInText("Cocody riviera 4");
  assert.ok(cocody.commune_id && !cocody.areas);
  assert.equal(placeInText("Abidjan Cocody palmarès").commune_id, cocody.commune_id);
  assert.equal(placeInText("Abidjan").areas!.length, 13);
  const ci = placeInText("CI");
  assert.equal(ci.commune_id, null); assert.equal(ci.areas, null);
  assert.ok(placeInText("Abidjan, Zone Industrielle de Yopougon").commune_id);
  for (const j of edu) assert.match(j.description, /Educarriere/);
});
ok("Educarriere: the paged list, each offer shown twice counted once", () => {
  const card = readFileSync(new URL("./fixtures/educarriere-list.html", import.meta.url), "utf8");
  const twice = `${card}${card}<span style="x">Page <span style="color:#ff9900;">5</span> sur 61</span>`;
  assert.equal(parseEducarriereList(twice).length, edu.length);
  assert.equal(educarrierePages(twice), 61);
  assert.equal(educarrierePages("<p>nothing</p>"), 1);
  assert.equal(educarriereUrl(1), "https://emploi.educarriere.ci/index.php/emploi-accueil");
  assert.equal(educarriereUrl(7), "https://emploi.educarriere.ci/index.php/emploi-accueil?page=7");
});
const aej = parseAejList(readFileSync(new URL("./fixtures/aej-list.html", import.meta.url), "utf8"));
ok("AEJ: offers read from the page's data, same ids as the rows added by hand", () => {
  assert.equal(aej.pages, 18);
  assert.equal(aej.jobs.length, 2);
  const [a, b] = aej.jobs;
  assert.equal(a.external_id, "web:aej-adja-182158-12-2026");
  assert.equal(a.url, "https://agenceemploijeunes.ci/offres-emploi/ADJA-182158-12-2026");
  assert.equal(a.kind, "stage");
  assert.equal(a.deadline, "2026-12-23");
  assert.equal(a.published_on, "2026-12-09");
  assert.equal(a.education, "BAC+2");
  assert.ok(a.commune_id, "Bingerville is a commune");
  assert.match(a.description, /2 postes/);
  assert.equal(b.organisation, "Entreprise confidentielle (via l'AEJ)");
  assert.equal(b.kind, "emploi");
  assert.equal(b.title, "Comptable");
  assert.equal(b.experience, "2 ans d'expérience", "the agency sends years as a number");
  assert.equal(a.experience, null);
  assert.deepEqual(parseAejList("<html></html>"), { jobs: [], pages: 0 });
  assert.equal(aejUrl(3), "https://agenceemploijeunes.ci/offres-emploi?show_all=1&page=3");
});
ok("titles: shouting and lost brackets tidied; same offer on two boards matches", () => {
  assert.equal(tidyTitle("RESPONSABLE STOCKS PRODUITS FINIS"), "Responsable stocks produits finis");
  assert.equal(tidyTitle("Chef de Projet (H/F"), "Chef de Projet (H/F)");
  assert.equal(sameOfferKey("COMPTABLE Sénior", "Kam Agri"), sameOfferKey("Comptable senior", "KAM AGRI"));
});
ok("CV pools without a real post are left out", () => {
  assert.ok(isTalentPool("We are looking for Cloud Engineer profiles / CVs to share with our clients for their future recruitment"));
  assert.ok(isTalentPool("Nous recherchons des profils / CV de DBA IMS/DB2 Z/OS (H/F) pour les transmettre à nos clients"));
  assert.ok(isTalentPool("Nous recherchons des cadres expérimentés pour des postes de Directeur RSE (H/F), afin d’anticiper les besoins"));
  assert.equal(isTalentPool("Nous recherchons un Consultant SAP ABAP (H/F) pour notre client, une société multinationale"), false);
  assert.equal(isTalentPool("Nous recrutons un Comptable Senior (H/F) pour notre client, une Fintech."), false);
});
ok("one job is listed once: copies on the same board are folded", () => {
  const ad = (id: string, over = {}) => ({ external_id: id, kind: "emploi" as const, title: "Coursier moto", organisation: "Courier CI", source_url: id, url: id, description: "x", education: null, experience: null, contract: null, place: "Abidjan", commune_id: null, areas: null, published_on: "2026-12-10", deadline: "2027-01-10", ...over });
  const ids = (r: ReturnType<typeof foldRepeats>) => [r.add.map((j) => j.external_id), r.moved.map((m) => `${m.from}>${m.to.external_id}`)];
  assert.deepEqual(ids(foldRepeats([ad("a"), ad("b")], [])), [["a"], []], "posted twice the same day");
  assert.deepEqual(ids(foldRepeats([ad("a"), ad("b", { published_on: "2026-12-20" })], [])), [["b"], []], "the newest copy is kept");
  assert.deepEqual(ids(foldRepeats([ad("b", { published_on: "2026-12-20", deadline: "2027-02-01" })], [ad("a")])), [[], ["a>b"]], "a newer copy takes the offer's place");
  assert.deepEqual(ids(foldRepeats([ad("a")], [ad("b", { published_on: "2026-12-20" })])), [[], []], "the older copy, still on the board the next day, does not come back");
  assert.deepEqual(ids(foldRepeats([ad("b", { place: "Bouaké" }), ad("c", { title: "Coursier vélo" })], [ad("a")])), [["b", "c"], []], "another town or title is another job");
  const u = { organisation: "Une entreprise" };
  assert.deepEqual(ids(foldRepeats([ad("b", { ...u, deadline: "2027-03-01" })], [ad("a", u)])), [["b"], []], "an unnamed employer with another closing date may be another job");
});
console.log(`${n} checks passed`);

ok("Abroad-only places are recognised, ours are not", () => {
  for (const p of ["BENIN", "GUINEE CONAKRY", "LISBONNE PORTUGAL", "Libreville", "Cotonou, Bénin", "Conakry Guinée"]) assert.equal(isAbroad(placeInText(p)), true, p);
  for (const p of ["Abidjan", "Cocody, riviera faya", "Zouan-Hounien", "CI", "SIEGE SOCIAL", "Abengourou"]) assert.equal(isAbroad(placeInText(p)), false, p);
});
