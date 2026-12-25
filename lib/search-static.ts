// The part of the one search bar that needs no database: services, procedures, library
// texts, communes and useful numbers, all from data shipped with the app. Pure functions,
// usable on the server and in tests.

import { communes } from "@/lib/ci-geo";
import { communeSlug, showcaseById } from "@/lib/communes";
import { demarches } from "@/lib/demarches";
import { demarcheIn } from "@/lib/demarches-en";
import { DOC_LABEL, USEFUL_NUMBERS } from "@/lib/everyday";
import { library } from "@/lib/library";
import { taglineIn } from "@/lib/communes-en";

export type Hit = { href: string; title: string; hint: string; external?: boolean };
/** `place`: the query is only a commune's name ("Yamoussoukro"), answered with that commune's card first. */
/** `missing`: nothing matched every word, so these are the results for all words but this one (as "Missing: x" on the big search engines). */
export type StaticResults = { services: Hit[]; demarches: Hit[]; library: Hit[]; communes: Hit[]; numbers: Hit[]; place: { id: number; name: string } | null; missing?: string };

export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * A light French/English stem, as search engines index words (Elasticsearch's french_light_stem,
 * Google's word forms): "légalisation", "légaliser" and "légalisée" all become "legalis", so a
 * query finds the page whatever form of the word either side uses. One suffix at most, and only
 * when at least 5 letters stay, so short words ("carte", "cni") are never cut; a doubled final
 * consonant is undoubled ("renouvellement", "renouveler").
 */
const SUFFIXES = ["issements", "issement", "ications", "ication", "ations", "ation", "ements", "ement", "ments", "ment", "euses", "euse", "ieres", "iere", "iers", "ier", "eurs", "eur", "ees", "ee", "es", "er", "ez", "e", "s", "x"];
export function stem(word: string) {
  for (const suf of SUFFIXES) {
    if (!word.endsWith(suf) || word.length - suf.length < 5) continue;
    const s = word.slice(0, -suf.length);
    return /(ll|nn|tt)$/.test(s) ? s.slice(0, -1) : s; // "renouvell(ement)" = "renouvel(er)"
  }
  return word;
}

/** Folded words of a text and their stems, built once per text. */
function index(texts: (string | null | undefined)[]) {
  const words = fold(texts.filter(Boolean).join(" ")).split(" ").filter(Boolean);
  return { hay: ` ${words.join(" ")}`, stems: words.map(stem) };
}

function hasWord(ix: ReturnType<typeof index>, w: string) {
  if (ix.hay.includes(` ${w}`)) return true; // the word, or the start of one (typing "passe" finds "passeport")
  const s = stem(w);
  // Same stem, or one a letter or two longer ("certifi(ée)" and "certif(ier)").
  return s.length >= 5 && ix.stems.some((h) => h.startsWith(s) || (h.length >= 5 && s.startsWith(h) && s.length - h.length <= 2));
}

/** Little words search engines skip: "certification de copie" must not need a "de" in the title. */
const STOP = new Set(["le", "la", "les", "un", "une", "de", "du", "des", "en", "au", "aux", "et", "ou", "pour", "sur", "the", "of", "for", "and", "to", "in", "my", "mon", "ma", "mes"]);
const queryWords = (q: string) => {
  const all = fold(q).split(" ").filter((w) => w.length > 1);
  const meaning = all.filter((w) => !STOP.has(w));
  return meaning.length ? meaning : all;
};

/** Every word of the query appears in the text (accents and case ignored; a word may be a prefix or another form of the same word). */
export function matches(q: string, ...texts: (string | null | undefined)[]) {
  const words = queryWords(q);
  if (!words.length) return false;
  const ix = index(texts);
  return words.every((w) => hasWord(ix, w));
}

type Service = { href: string; fr: string; en: string; hint: { fr: string; en: string }; keys: string };
/** The everyday services, with the words people type to reach them. */
const SERVICES: Service[] = [
  { href: "/ma-commune/pharmacies", fr: "Pharmacies de garde", en: "On-duty pharmacies", hint: { fr: "La liste de la semaine, par commune", en: "This week's list, by commune" }, keys: "pharmacie pharmacies pharmacy chemist garde medicament medicaments nuit dimanche sante ouverte" },
  { href: "/ma-commune/prix", fr: "Prix officiels du carburant et du gaz", en: "Official fuel and gas prices", hint: { fr: "Super, gasoil, pétrole, butane", en: "Petrol, diesel, kerosene, butane" }, keys: "prix carburant essence super sans plomb gasoil gazoil petrole gaz butane bouteille pompe litre" },
  { href: "/ma-commune/numeros", fr: "Numéros utiles", en: "Useful numbers", hint: { fr: "SAMU, pompiers, police, CIE, SODECI", en: "Ambulance, fire, police, power, water" }, keys: "numero numeros urgence telephone appeler samu pompiers police cie sodeci secours" },
  { href: "/ma-commune/alertes", fr: "Alertes de ma commune", en: "Alerts in my commune", hint: { fr: "Coupures, inondations, routes", en: "Cuts, floods, roads" }, keys: "alerte alertes coupure courant electricite eau inondation pluie route delestage" },
  { href: "/idees?type=signalement", fr: "Signaler un problème", en: "Report a problem", hint: { fr: "Route, éclairage, ordures, caniveau", en: "Road, lights, rubbish, drain" }, keys: "signaler signalement probleme nid poule route ordures eclairage lampadaire caniveau idee idees" },
  { href: "/demarches/rappels", fr: "Rappels de mes papiers", en: "Document reminders", hint: { fr: "Avant l'expiration de vos documents", en: "Before your documents expire" }, keys: "rappel rappels expiration expire renouveler renouvellement papiers documents cni passeport permis" },
  { href: "/demarches/emplois", fr: "Emplois et concours", en: "Jobs and exams", hint: { fr: "Offres, concours, stages, formations", en: "Offers, exams, internships, training" }, keys: "emploi emplois travail job boulot concours stage stages formation bourse recrutement offre" },
  { href: "/demarches/elections", fr: "Élections", en: "Elections", hint: { fr: "Liste électorale, inscription", en: "Electoral list, registration" }, keys: "election elections vote voter electeur electorale liste inscription cei carte" },
  { href: "/ma-commune", fr: "Météo de ma commune", en: "Weather in my commune", hint: { fr: "Pluie, chaleur, les prochains jours", en: "Rain, heat, the next days" }, keys: "meteo temps pluie pluies orage orages chaleur temperature prevision previsions weather rain forecast" },
  { href: "/ma-commune", fr: "Ma commune et mes élus", en: "My commune and officials", hint: { fr: "Maire, député, alertes, services", en: "Mayor, MP, alerts, services" }, keys: "ma commune mes elus maire depute mairie" },
  { href: "/bibliotheque", fr: "Bibliothèque des textes", en: "Library of texts", hint: { fr: "Constitution, codes, lois", en: "Constitution, codes, laws" }, keys: "bibliotheque constitution loi lois code codes texte textes" },
];

/**
 * The commune named in a query, and the query without it: "pharmacie de garde bouake" is
 * Bouaké + "pharmacie de garde". Longest names first, so "Grand-Bassam" wins over "Bassam".
 */
const byLength = [...communes].sort((a, b) => b.name.length - a.name.length).map((c) => ({ c, f: fold(c.name) }));
export function communeInQuery(q: string): { id: number; name: string; rest: string } | null {
  const fq = ` ${fold(q)} `;
  for (const { c, f } of byLength) {
    if (f.length < 3) continue;
    const at = fq.indexOf(` ${f} `);
    if (at >= 0) return { id: c.id, name: c.name, rest: (fq.slice(0, at) + " " + fq.slice(at + f.length + 2)).replace(/\b(a|au|de|du|des|d|en|sur|pour|in|at)\b/g, " ").replace(/\s+/g, " ").trim() };
  }
  return null;
}

const isEmpty = (r: StaticResults) => !r.place && ![r.services, r.demarches, r.library, r.communes, r.numbers].some((l) => l.length);

export function searchStatic(q: string, lang: "fr" | "en", limit = 6): StaticResults {
  const exact = searchEvery(q, lang, limit);
  if (!isEmpty(exact)) return exact;
  // Nothing has every word ("impôt foncier"): the best results that miss one word, and which word,
  // rather than an empty page. Only words that carry meaning are dropped, the longest kept longest.
  const words = queryWords(q);
  if (words.length < 2 || words.length > 5) return exact;
  const order = [...words].sort((a, b) => a.length - b.length);
  for (const drop of order) {
    const rest = words.filter((w) => w !== drop).join(" ");
    const r = searchEvery(rest, lang, limit);
    if (!isEmpty(r)) return { ...r, place: null, missing: q.split(/\s+/).find((t) => fold(t) === drop) ?? drop };
  }
  return exact;
}

function searchEvery(q: string, lang: "fr" | "en", limit: number): StaticResults {
  let services = SERVICES.filter((s) => matches(q, s.fr, s.en, s.keys)).slice(0, 4).map((s) => ({ href: s.href, title: s[lang], hint: s.hint[lang] }));
  // "pharmacie bouake": straight to that commune's on-duty pharmacies, first.
  const place = communeInQuery(q);
  if (place && place.rest && SERVICES[0] && matches(place.rest, SERVICES[0].fr, SERVICES[0].en, SERVICES[0].keys)) {
    const hit = { href: `/ma-commune/pharmacies?commune=${place.id}`, title: lang === "fr" ? `Pharmacies de garde à ${place.name}` : `On-duty pharmacies in ${place.name}`, hint: lang === "fr" ? "Cette semaine, ou les plus proches" : "This week, or the nearest" };
    services = [hit, ...services.filter((h) => h.href !== "/ma-commune/pharmacies")].slice(0, 4);
  }
  const docKeys = (id: string) => Object.values(DOC_LABEL).filter((d) => d.demarche === id).map((d) => `${d.fr} ${d.en}`).join(" ");
  // Matches the French and the English text, shows the reader's.
  // Best first: the procedure named in the query ("passeport", "carte d'identité") before the ones
  // that only mention it in their summary (the nationality certificate asks for an ID card too).
  const ranked = demarches
    .map((d, i) => {
      const e = demarcheIn(d, "en");
      if (!matches(q, d.title, d.keys, d.summary, d.organisme, d.theme, docKeys(d.id), e.title, e.summary)) return null;
      const score = matches(q, d.title) || matches(q, e.title) || matches(q, d.keys) ? 2 : matches(q, docKeys(d.id)) ? 1 : 0;
      return { d, i, score };
    })
    .filter((x): x is { d: (typeof demarches)[number]; i: number; score: number } => x !== null)
    .sort((a, b) => b.score - a.score || a.i - b.i);
  let dem = ranked.slice(0, limit).map(({ d }) => { const x = demarcheIn(d, lang); return { href: `/demarches/${d.id}`, title: x.title, hint: x.summary }; });
  // The procedure the query names is the answer: it goes to the very top (the Services row), as
  // the top hit of the big search engines does, unless a commune's pharmacies already lead.
  if (ranked[0]?.score === 2 && dem[0] && !services[0]?.href.includes("pharmacies?commune=")) {
    services = [dem[0], ...services].slice(0, 4);
    dem = dem.slice(1);
  }
  const lib = library
    .filter((e) => matches(q, e.title, e.short, e.reference, e.summary))
    .slice(0, limit)
    .map((e) => ({ href: `/bibliotheque/${e.id}`, title: e.title, hint: e.reference }));
  // A query that is only a commune's name gets that commune's card at the top (as the big search
  // engines answer a place name), so it is not listed again below.
  const only = place && !place.rest ? { id: place.id, name: place.name } : null;
  const comm = communes
    .filter((c) => matches(q, c.name) && c.id !== only?.id)
    .slice(0, limit)
    .map((c) => ({ href: `/decouvertes/${communeSlug(c.id)}`, title: c.name, hint: (showcaseById.get(c.id) && taglineIn(showcaseById.get(c.id)!.slug, showcaseById.get(c.id)!.tagline, lang)) || (lang === "fr" ? "Découvrir la commune" : "Discover the commune") }));
  const nums = USEFUL_NUMBERS.filter((n) => matches(q, n.name.fr, n.name.en, n.what.fr, n.what.en, n.numbers.join(" ")))
    .slice(0, limit)
    .map((n) => ({ href: "/ma-commune/numeros", title: `${n.name[lang]} · ${n.numbers.join(", ")}`, hint: n.what[lang] }));
  return { services, demarches: dem, library: lib, communes: comm, numbers: nums, place: only };
}
