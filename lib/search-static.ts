// The part of the one search bar that needs no database: services, procedures, library
// texts, communes and useful numbers, all from data shipped with the app. Pure functions,
// usable on the server and in tests.

import { communes } from "@/lib/ci-geo";
import { communeSlug, showcaseById } from "@/lib/communes";
import { demarches } from "@/lib/demarches";
import { DOC_LABEL, USEFUL_NUMBERS } from "@/lib/everyday";
import { library } from "@/lib/library";

export type Hit = { href: string; title: string; hint: string; external?: boolean };
export type StaticResults = { services: Hit[]; demarches: Hit[]; library: Hit[]; communes: Hit[]; numbers: Hit[] };

export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Every word of the query appears in the text (accents and case ignored; a word may be a prefix). */
export function matches(q: string, ...texts: (string | null | undefined)[]) {
  const words = fold(q).split(" ").filter((w) => w.length > 1);
  if (!words.length) return false;
  const hay = ` ${fold(texts.filter(Boolean).join(" "))}`;
  return words.every((w) => hay.includes(` ${w}`));
}

type Service = { href: string; fr: string; en: string; hint: { fr: string; en: string }; keys: string };
/** The everyday services, with the words people type to reach them. */
const SERVICES: Service[] = [
  { href: "/ma-commune/pharmacies", fr: "Pharmacies de garde", en: "On-duty pharmacies", hint: { fr: "La liste de la semaine, par commune", en: "This week's list, by commune" }, keys: "pharmacie pharmacies garde medicament nuit dimanche sante" },
  { href: "/ma-commune/prix", fr: "Prix officiels du carburant et du gaz", en: "Official fuel and gas prices", hint: { fr: "Super, gasoil, pétrole, butane", en: "Petrol, diesel, kerosene, butane" }, keys: "prix carburant essence super sans plomb gasoil gazoil petrole gaz butane bouteille pompe litre" },
  { href: "/ma-commune/numeros", fr: "Numéros utiles", en: "Useful numbers", hint: { fr: "SAMU, pompiers, police, CIE, SODECI", en: "Ambulance, fire, police, power, water" }, keys: "numero numeros urgence telephone appeler samu pompiers police cie sodeci secours" },
  { href: "/ma-commune/alertes", fr: "Alertes de ma commune", en: "Alerts in my commune", hint: { fr: "Coupures, inondations, routes", en: "Cuts, floods, roads" }, keys: "alerte alertes coupure courant electricite eau inondation pluie route delestage" },
  { href: "/idees?type=signalement", fr: "Signaler un problème", en: "Report a problem", hint: { fr: "Route, éclairage, ordures, caniveau", en: "Road, lights, rubbish, drain" }, keys: "signaler signalement probleme nid poule route ordures eclairage lampadaire caniveau idee idees" },
  { href: "/demarches/rappels", fr: "Rappels de mes papiers", en: "Document reminders", hint: { fr: "Avant l'expiration de vos documents", en: "Before your documents expire" }, keys: "rappel rappels expiration expire renouveler renouvellement papiers documents cni passeport permis" },
  { href: "/demarches/emplois", fr: "Emplois et concours", en: "Jobs and exams", hint: { fr: "Offres, concours, stages, formations", en: "Offers, exams, internships, training" }, keys: "emploi emplois travail job boulot concours stage stages formation bourse recrutement offre" },
  { href: "/demarches/elections", fr: "Élections", en: "Elections", hint: { fr: "Liste électorale, inscription", en: "Electoral list, registration" }, keys: "election elections vote voter electeur electorale liste inscription cei carte" },
  { href: "/ma-commune", fr: "Ma commune et mes élus", en: "My commune and officials", hint: { fr: "Maire, député, alertes, services", en: "Mayor, MP, alerts, services" }, keys: "ma commune mes elus maire depute mairie" },
  { href: "/bibliotheque", fr: "Bibliothèque des textes", en: "Library of texts", hint: { fr: "Constitution, codes, lois", en: "Constitution, codes, laws" }, keys: "bibliotheque constitution loi lois code codes texte textes" },
];

export function searchStatic(q: string, lang: "fr" | "en", limit = 6): StaticResults {
  const services = SERVICES.filter((s) => matches(q, s.fr, s.en, s.keys)).slice(0, 4).map((s) => ({ href: s.href, title: s[lang], hint: s.hint[lang] }));
  const docKeys = (id: string) => Object.values(DOC_LABEL).filter((d) => d.demarche === id).map((d) => `${d.fr} ${d.en}`).join(" ");
  const dem = demarches
    .filter((d) => matches(q, d.title, d.summary, d.organisme, d.theme, docKeys(d.id)))
    .slice(0, limit)
    .map((d) => ({ href: `/demarches/${d.id}`, title: d.title, hint: d.summary }));
  const lib = library
    .filter((e) => matches(q, e.title, e.short, e.reference, e.summary))
    .slice(0, limit)
    .map((e) => ({ href: `/bibliotheque/${e.id}`, title: e.title, hint: e.reference }));
  const comm = communes
    .filter((c) => matches(q, c.name))
    .slice(0, limit)
    .map((c) => ({ href: `/decouvertes/${communeSlug(c.id)}`, title: c.name, hint: showcaseById.get(c.id)?.tagline || (lang === "fr" ? "Découvrir la commune" : "Discover the commune") }));
  const nums = USEFUL_NUMBERS.filter((n) => matches(q, n.name.fr, n.name.en, n.what.fr, n.what.en, n.numbers.join(" ")))
    .slice(0, limit)
    .map((n) => ({ href: "/ma-commune/numeros", title: `${n.name[lang]} · ${n.numbers.join(", ")}`, hint: n.what[lang] }));
  return { services, demarches: dem, library: lib, communes: comm, numbers: nums };
}
