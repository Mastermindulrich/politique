// Pure checks: what English readers see for French directory data (office titles, places,
// library, communes). Run: node --experimental-strip-types tests/english-labels.test.mts
import { readFileSync, readdirSync } from "node:fs";
const { officialTitle, officialNote, officialSource } = await import("../lib/official-title.ts");
const { placeName } = await import("../lib/ci-geo.ts");
const { libraryIn } = await import("../lib/library-en.ts");
const { library } = await import("../lib/library.ts");
const { taglineIn, productIn } = await import("../lib/communes-en.ts");

let passed = 0;
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`ASSERT ${m}: ${String(a)} !== ${String(b)}`); passed++; };
const ok = (c: boolean, m: string) => { if (!c) throw new Error(`ASSERT ${m}`); passed++; };

// The titles on Ulrich's screenshot.
eq(officialTitle("Maire de Cocody", "en"), "Mayor of Cocody", "mayor");
eq(officialTitle("Député de la circonscription n° 41", "en"), "MP for constituency no. 41", "MP");
eq(officialTitle("Ministre-Gouverneur du District autonome d'Abidjan", "en"), "Minister-Governor of the Abidjan Autonomous District", "governor");
eq(officialTitle("Président de la République", "en"), "President of the Republic", "president");
eq(officialTitle("Vice-Président de la République", "en"), "Vice-President of the Republic", "vice-president");
eq(officialTitle("Premier Ministre, Chef du Gouvernement", "en"), "Prime Minister, Head of Government", "prime minister");
eq(officialTitle("Préfète de région du Bélier, préfète du département de Toumodi", "en"), "Prefect of the Bélier region, prefect of the Toumodi department", "prefect");
eq(officialTitle("Maire du Plateau", "en"), "Mayor of Le Plateau", "Plateau");
eq(officialTitle("Maire de Cocody", "fr"), "Maire de Cocody", "French unchanged");
eq(officialTitle(null, "en"), null, "no title");
eq(officialTitle("Titre inconnu", "en"), "Titre inconnu", "unknown left as is");
eq(officialNote("Le maire élu en 2023 est décédé ; l'intérim n'est pas encore publié.", "en"), "The mayor elected in 2023 has died; the acting mayor has not been announced yet.", "note");

// Every title and role in the directory has an English version, and every source.
const FR_WORDS = /Député|Maire|Ministre |Préf|Sénat|Président|Conseil|Assemblée|chargé|auprès| du | des | et /;
for (const f of readdirSync("data/officials")) {
  const d = JSON.parse(readFileSync(`data/officials/${f}`, "utf8"));
  ok(officialSource(d.source_label, "en") !== d.source_label, `source of ${f}`);
  for (const o of d.offices) {
    for (const k of ["title", "role"]) {
      if (!o[k]) continue;
      const en = officialTitle(o[k], "en");
      ok(en !== o[k] && !FR_WORDS.test(en), `${k} "${o[k]}" -> "${en}"`);
    }
  }
}

eq(placeName("District autonome d'Abidjan", "en"), "Abidjan Autonomous District", "district");
eq(placeName("Diaspora — Asie et Océanie", "en"), "Diaspora — Asia and Oceania", "diaspora");
eq(placeName("Cocody", "en"), "Cocody", "commune name");

for (const e of library) {
  const en = libraryIn(e, "en");
  ok(en.title !== e.title || e.title === "Constitution", `library title ${e.id}`);
  ok(en.summary !== e.summary && en.reference !== e.reference, `library summary/reference ${e.id}`);
  if (e.edition) ok(en.edition!.version !== e.edition.version, `edition version ${e.id}`);
}

const showcase = JSON.parse(readFileSync("data/communes/showcase.json", "utf8")) as { slug: string; tagline: string; products: string[] }[];
for (const s of showcase) {
  ok(taglineIn(s.slug, s.tagline, "en") !== s.tagline, `tagline ${s.slug}`);
  for (const p of s.products) ok(productIn(p, "en") !== p || ["Kedjenou", "Attiéké", "Néré", "Fonio", "Transport", "Services", "Finance", "Administration", "Sculpture", "Horticulture", "Freelance"].includes(p), `product ${p}`);
}

console.log(`english-labels: ${passed} checks passed`);
