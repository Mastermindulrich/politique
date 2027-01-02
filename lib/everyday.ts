// "Au quotidien": the everyday services around a commune (alerts, on-duty pharmacies,
// official prices, useful numbers, jobs and exams, document reminders, neighbourhood
// reports). Labels and static, sourced data live here; rows live in the database
// (migration 0015). No server or browser imports.

import { communes, slugify } from "@/lib/ci-geo";

type L = { fr: string; en: string };

// --- Commune alerts ------------------------------------------------------------------
export const ALERT_KINDS = ["meteo", "inondation", "electricite", "eau", "route", "sante", "securite", "evenement", "autre"] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_LABEL: Record<AlertKind, L & { emoji: string }> = {
  meteo: { fr: "Météo", en: "Weather", emoji: "🌧️" },
  inondation: { fr: "Inondation", en: "Flooding", emoji: "🌊" },
  electricite: { fr: "Électricité", en: "Electricity", emoji: "⚡" },
  eau: { fr: "Eau", en: "Water", emoji: "🚰" },
  route: { fr: "Circulation", en: "Traffic", emoji: "🚧" },
  sante: { fr: "Santé", en: "Health", emoji: "🩺" },
  securite: { fr: "Sécurité", en: "Safety", emoji: "🛡️" },
  evenement: { fr: "Événement", en: "Event", emoji: "📣" },
  autre: { fr: "Information", en: "Notice", emoji: "ℹ️" },
};
export const ALERT_LEVELS = ["info", "vigilance", "urgent"] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];
export const LEVEL_LABEL: Record<AlertLevel, L> = {
  info: { fr: "Information", en: "Information" },
  vigilance: { fr: "Vigilance", en: "Watch" },
  urgent: { fr: "Urgent", en: "Urgent" },
};
export type CommuneAlert = {
  id: string;
  commune_id: number | null;
  kind: AlertKind;
  level: AlertLevel;
  title: string;
  body: string;
  source_url: string | null;
  source_label: string | null;
  starts_at: string;
  ends_at: string | null;
  author_id: string | null;
  cancelled_at: string | null;
  created_at: string;
};

// --- Neighbourhood reports (in the idea box) -----------------------------------------
export const REPORT_CATEGORIES = ["voirie", "eclairage", "ordures", "eau", "electricite", "inondation", "securite", "sante", "transport", "ecole", "autre"] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];
export const REPORT_LABEL: Record<ReportCategory, L & { emoji: string }> = {
  voirie: { fr: "Route, nid-de-poule", en: "Road, pothole", emoji: "🕳️" },
  eclairage: { fr: "Éclairage public", en: "Street lighting", emoji: "💡" },
  ordures: { fr: "Ordures, salubrité", en: "Rubbish, sanitation", emoji: "🗑️" },
  eau: { fr: "Eau, fuite", en: "Water, leak", emoji: "🚰" },
  electricite: { fr: "Électricité", en: "Electricity", emoji: "⚡" },
  inondation: { fr: "Caniveau, inondation", en: "Drain, flooding", emoji: "🌊" },
  securite: { fr: "Sécurité", en: "Safety", emoji: "🛡️" },
  sante: { fr: "Santé", en: "Health", emoji: "🩺" },
  transport: { fr: "Transport", en: "Transport", emoji: "🚌" },
  ecole: { fr: "École", en: "School", emoji: "🏫" },
  autre: { fr: "Autre", en: "Other", emoji: "📌" },
};
/** The idea box statuses, worded for a reported problem. */
export const REPORT_STATUS: Record<"nouvelle" | "etudiee" | "adoptee" | "refusee", L> = {
  nouvelle: { fr: "Signalé", en: "Reported" },
  etudiee: { fr: "Pris en charge", en: "Being handled" },
  adoptee: { fr: "Résolu", en: "Fixed" },
  refusee: { fr: "Non retenu", en: "Not taken up" },
};

// --- Jobs and opportunities -----------------------------------------------------------
export const OPPORTUNITY_KINDS = ["emploi", "concours", "stage", "formation", "bourse", "benevolat"] as const;
export type OpportunityKind = (typeof OPPORTUNITY_KINDS)[number];
export const OPPORTUNITY_LABEL: Record<OpportunityKind, L> = {
  emploi: { fr: "Emploi", en: "Job" },
  concours: { fr: "Concours", en: "Exam" },
  stage: { fr: "Stage", en: "Internship" },
  formation: { fr: "Formation", en: "Training" },
  bourse: { fr: "Bourse", en: "Scholarship" },
  benevolat: { fr: "Bénévolat", en: "Volunteering" },
};
export type Opportunity = {
  id: string;
  kind: OpportunityKind;
  title: string;
  organisation: string;
  commune_id: number | null;
  /** Several towns (an Abidjan offer covers its 13 communes). With commune_id null too: whole country. */
  areas: number[] | null;
  place: string | null;
  description: string;
  url: string | null;
  contact: string | null;
  deadline: string | null;
  source_label: string | null;
  source_url: string | null;
  /** Set on offers indexed from a job board: "emploi.ci:1782593". */
  external_id: string | null;
  contract: string | null;
  education: string | null;
  experience: string | null;
  salary: string | null;
  sector: string | null;
  apply_how: string | null;
  published_on: string | null;
  status: "open" | "closed";
  closed_reason: string | null;
  /** The employer takes applications here (verified employers only). */
  in_app_apply: boolean;
  applications_count: number;
  reports_count: number;
  author_id: string | null;
  is_hidden: boolean;
  created_at: string;
};
export const APPLICATION_STATUSES = ["sent", "seen", "shortlisted", "declined", "hired"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const APPLICATION_LABEL: Record<ApplicationStatus, L> = {
  sent: { fr: "Envoyée", en: "Sent" },
  seen: { fr: "Vue par l'employeur", en: "Seen by the employer" },
  shortlisted: { fr: "Retenue pour la suite", en: "Shortlisted" },
  declined: { fr: "Non retenue", en: "Not selected" },
  hired: { fr: "Embauché(e)", en: "Hired" },
};
export type OpportunityApplication = {
  id: string;
  opportunity_id: string;
  applicant_id: string;
  message: string;
  phone: string | null;
  cv_path: string | null;
  cv_name: string | null;
  status: ApplicationStatus;
  created_at: string;
  updated_at: string;
};
export const JOB_REPORT_REASONS = ["closed", "scam", "wrong"] as const;
export type JobReportReason = (typeof JOB_REPORT_REASONS)[number];
export const JOB_REPORT_LABEL: Record<JobReportReason, L & { help: L }> = {
  closed: { fr: "L'offre est fermée", en: "The offer is closed", help: { fr: "Poste pourvu, lien mort, date dépassée.", en: "Filled, dead link, past its date." } },
  scam: { fr: "On me demande de l'argent", en: "I am asked for money", help: { fr: "Frais de dossier, formation payante, « caution » : c'est une arnaque.", en: "Fees, paid training, a “deposit”: that is a scam." } },
  wrong: { fr: "Une information est fausse", en: "Something is wrong", help: { fr: "Mauvais lieu, mauvais employeur, mauvais contact.", en: "Wrong place, employer or contact." } },
};
/** How long ago an offer came out, in words people use. */
export function postedAgo(o: Pick<Opportunity, "published_on" | "created_at">, lang: "fr" | "en", now = new Date()) {
  const d = new Date(`${o.published_on ?? o.created_at.slice(0, 10)}T12:00:00Z`);
  const days = Math.max(0, Math.round((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12) - d.getTime()) / 86_400_000));
  const fr = lang === "fr";
  if (days === 0) return fr ? "Aujourd'hui" : "Today";
  if (days === 1) return fr ? "Hier" : "Yesterday";
  if (days < 7) return fr ? `Il y a ${days} jours` : `${days} days ago`;
  if (days < 31) { const w = Math.round(days / 7); return fr ? `Il y a ${w} semaine${w > 1 ? "s" : ""}` : `${w} week${w > 1 ? "s" : ""} ago`; }
  const m = Math.round(days / 30);
  return fr ? `Il y a ${m} mois` : `${m} month${m > 1 ? "s" : ""} ago`;
}
/** Days left before the deadline (0 = today), or null. */
export function daysLeft(deadline: string | null, now = new Date()) {
  if (!deadline) return null;
  return Math.round((new Date(`${deadline}T12:00:00Z`).getTime() - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12)) / 86_400_000);
}
/** Still taking applications: open, and its deadline (if any) not passed. */
export function offerOpen(o: { status: string; deadline: string | null }, now = new Date()) {
  const left = daysLeft(o.deadline, now);
  return o.status === "open" && (left === null || left >= 0);
}
/** A phone number inside a contact line, as a tel: link, when there is one. */
export function contactPhone(contact: string | null) {
  const m = (contact ?? "").match(/(?:\+?225[\s.-]?)?(?:\d[\s.-]?){10}/);
  if (!m) return null;
  const digits = m[0].replace(/\D/g, "");
  return `+225${digits.length > 10 ? digits.slice(-10) : digits}`;
}
export function contactEmail(contact: string | null) {
  return (contact ?? "").match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0] ?? null;
}

/** The contract as stored (French, as employers write it) and how English readers see it. */
export const CONTRACT_EN: Record<string, string> = { CDI: "Permanent contract", CDD: "Fixed-term contract", Stage: "Internship", "Intérim": "Temporary work", "Temps partiel": "Part-time", Freelance: "Freelance", Alternance: "Work-study" };
export const contractLabel = (c: string, lang: "fr" | "en") => (lang === "fr" ? c : c.split(/\s*(,|&)\s*/).map((p) => CONTRACT_EN[p] ?? p).join(" ").replace(/ ([,&]) /g, (_, s) => (s === "," ? ", " : " & ")));

/** Official places to look for public jobs and exams, always shown (checked 2 December 2026). */
export const OPPORTUNITY_PORTALS = [
  { l: "Concours administratifs (guichet unique)", u: "https://gucaci.ciconcours.com/", d: "Inscription, paiement et rendez-vous pour les concours de la Fonction publique.", en: ["Civil service exams (one-stop portal)", "Registration, payment and appointments for civil service exams."] },
  { l: "Ministère de la Fonction publique", u: "https://www.fonctionpublique.gouv.ci/", d: "Arrêtés d'ouverture, calendriers, résultats.", en: ["Ministry of the Civil Service", "Exam notices, timetables, results."] },
  { l: "Agence Emploi Jeunes", u: "https://agenceemploijeunes.ci/", d: "Offres d'emploi, stages et programmes pour les 16-40 ans.", en: ["Youth Employment Agency", "Jobs, internships and programmes for 16 to 40 year olds."] },
];

// --- Document reminders ---------------------------------------------------------------
export const DOC_TYPES = ["cni", "passeport", "permis", "carte_grise", "visite_technique", "assurance_auto", "carte_resident", "cmu", "carte_consulaire", "visa", "autre"] as const;
export type DocType = (typeof DOC_TYPES)[number];
/** Each document, with the démarche page that explains how to renew it (when there is one). */
export const DOC_LABEL: Record<DocType, L & { demarche?: string }> = {
  cni: { fr: "Carte nationale d'identité", en: "National ID card", demarche: "carte-identite" },
  passeport: { fr: "Passeport", en: "Passport", demarche: "passeport" },
  permis: { fr: "Permis de conduire", en: "Driving licence", demarche: "permis-carte-grise" },
  carte_grise: { fr: "Carte grise", en: "Vehicle registration", demarche: "permis-carte-grise" },
  visite_technique: { fr: "Visite technique du véhicule", en: "Vehicle inspection" },
  assurance_auto: { fr: "Assurance auto", en: "Car insurance" },
  carte_resident: { fr: "Carte de résident", en: "Residence card", demarche: "carte-resident" },
  cmu: { fr: "Carte CMU", en: "CMU health card", demarche: "cmu" },
  carte_consulaire: { fr: "Carte consulaire", en: "Consular card" },
  visa: { fr: "Visa", en: "Visa" },
  autre: { fr: "Autre document", en: "Other document" },
};
export type DocumentReminder = { id: string; doc_type: DocType; label: string | null; expires_on: string; last_notice: number | null; created_at: string };

/** Days left before a date (Abidjan time, UTC+0). Negative once past. */
export function daysUntil(date: string, now = new Date()) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((Date.parse(date + "T00:00:00Z") - today) / 86_400_000);
}

// --- Official prices -------------------------------------------------------------------
export type PriceNotice = { id: string; product: string; label: string; unit: string; price_fcfa: number; valid_from: string; valid_to: string | null; source_label: string; source_url: string | null };

// --- Useful numbers --------------------------------------------------------------------
export type UsefulNumber = { id: string; name: L; numbers: string[]; what: L; group: "urgence" | "services" | "droits"; source: string };
/**
 * Checked 2 December 2026 on the government's own pages: the "Bon à savoir: urgence"
 * post of the official government account, the foreign ministry's useful numbers and the
 * official CIE and SODECI pages.
 */
export const USEFUL_NUMBERS: UsefulNumber[] = [
  { id: "samu", group: "urgence", name: { fr: "SAMU", en: "Ambulance (SAMU)" }, numbers: ["185"], what: { fr: "Urgence médicale, malaise, accident grave", en: "Medical emergency" }, source: "https://diplomatie.gouv.ci/numeros-utiles" },
  { id: "pompiers", group: "urgence", name: { fr: "Sapeurs-pompiers (GSPM)", en: "Fire brigade (GSPM)" }, numbers: ["180"], what: { fr: "Incendie, accident, noyade, secours", en: "Fire, accident, rescue" }, source: "https://diplomatie.gouv.ci/numeros-utiles" },
  { id: "police", group: "urgence", name: { fr: "Police secours", en: "Police emergency" }, numbers: ["100", "110", "111", "170"], what: { fr: "Danger, agression, vol, violence", en: "Danger, assault, theft, violence" }, source: "https://diplomatie.gouv.ci/numeros-utiles" },
  { id: "onpc", group: "urgence", name: { fr: "Protection civile (ONPC)", en: "Civil protection (ONPC)" }, numbers: ["07 89 32 32 32"], what: { fr: "Inondation, éboulement, catastrophe", en: "Flooding, landslide, disaster" }, source: "https://www.facebook.com/gouvciofficiel/posts/1636132585225073/" },
  { id: "cie", group: "services", name: { fr: "CIE (électricité)", en: "CIE (electricity)" }, numbers: ["179"], what: { fr: "Panne, coupure, danger électrique", en: "Outage, electrical danger" }, source: "https://www.facebook.com/PageofficielleCIE/posts/738138828460019/" },
  { id: "sodeci", group: "services", name: { fr: "SODECI (eau)", en: "SODECI (water)" }, numbers: ["175"], what: { fr: "Coupure d'eau, fuite sur le réseau", en: "Water cut, network leak" }, source: "https://www.facebook.com/PageofficielleSODECI/posts/2869057163160689/" },
];

// --- On-duty pharmacies -------------------------------------------------------------------
/**
 * True once a week's pharmacies are no longer on duty. A list published "Saturday to Friday" runs
 * until the next Saturday, 8 AM in Abidjan (= UTC). `ends_on` is that Friday.
 */
export function dutyOver(endsOn: string, now = Date.now()): boolean {
  return now >= Date.parse(`${endsOn}T00:00:00Z`) + 32 * 3_600_000;
}

export type Pharmacy = { id: string; commune_id: number | null; zone: string; name: string; phone: string | null; place: string | null; starts_on: string; ends_on: string; source_label: string; source_url: string | null };

const ABIDJAN_ZONES: [RegExp, string][] = [
  [/^ABOBO/, "Abobo"], [/^ADJAME/, "Adjamé"], [/^ATTECOUBE/, "Attécoubé"], [/^COCODY|^ZONE AKOUEDO/, "Cocody"],
  [/^KOUMASSI/, "Koumassi"], [/^MARCORY/, "Marcory"], [/^PLATEAU/, "Plateau"], [/^PORT[ -]BOUET/, "Port-Bouët"],
  [/^TREICHVILLE/, "Treichville"], [/^YOPOUGON/, "Yopougon"], [/^ANYAMA/, "Anyama"], [/^BINGERVILLE/, "Bingerville"],
  [/^SONGON/, "Songon"], [/^ALEPE/, "Alépé"],
  // Interior towns the list spells differently from the commune's official name.
  [/^AGNIBILEKROU?$/, "Agnibilékrou"],
];
const byName = new Map(communes.map((c) => [slugify(c.name), c.id]));
/**
 * The commune of a zone as the weekly list writes it ("COCODY - II PLATEAUX" is Cocody). The list
 * does not always start with the commune ("SONGON + KM 17" one week, "KM 17 + SONGON" the next),
 * so each place it names is tried in turn, the first one first.
 */
export function zoneCommune(zone: string): number | null {
  const z = zone.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
  for (const part of [z, ...z.split(/\s+-\s+|\s*\+\s*/)]) {
    const known = ABIDJAN_ZONES.find(([re]) => re.test(part))?.[1];
    const id = byName.get(slugify(known ?? part));
    if (id) return id;
  }
  return null;
}

const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const decode = (s: string) =>
  s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&nbsp;|&#160;/g, " ").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

/**
 * Reads the weekly list page ("du Samedi 28 Novembre au Vendredi 04 Décembre 2026",
 * then a table: zone | pharmacy | pharmacist - TEL. number). Returns nothing it cannot
 * read with certainty: no week, no rows.
 */
export function parsePharmacyList(html: string): { starts_on: string; ends_on: string; rows: { zone: string; name: string; phone: string | null }[] } | null {
  const head = plain(decode(html.match(/Pharmacies de garde[^<]{0,40}:\s*du[^<]{10,80}/i)?.[0] ?? ""));
  const m = head.match(/du \w+ (\d{1,2}) (\w+)(?: (\d{4}))? au \w+ (\d{1,2}) (\w+) (\d{4})/);
  if (!m) return null;
  const [, d1, mo1, y1, d2, mo2, y2] = m;
  const m1 = MONTHS.indexOf(mo1), m2 = MONTHS.indexOf(mo2);
  if (m1 < 0 || m2 < 0) return null;
  const year2 = Number(y2);
  const year1 = y1 ? Number(y1) : m1 > m2 ? year2 - 1 : year2;
  const iso = (y: number, mo: number, d: string) => `${y}-${String(mo + 1).padStart(2, "0")}-${d.padStart(2, "0")}`;
  const rows: { zone: string; name: string; phone: string | null }[] = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => decode(c[1]));
    if (cells.length < 3 || !/pharmacie/i.test(cells[1])) continue;
    const tel = cells[2].match(/T[EÉ]L\.?\s*:?\s*([\d\s]{8,20})/i)?.[1]?.trim() ?? null;
    rows.push({ zone: cells[0].slice(0, 120), name: cells[1].slice(0, 120), phone: tel });
  }
  return { starts_on: iso(year1, m1, d1), ends_on: iso(year2, m2, d2), rows };
}

/** The weekly lists read every day: Abidjan's communes, and the towns of the interior. */
export const PHARMACY_SOURCES = [
  { key: "abidjan", label: "pharmacies-de-garde.ci", url: "https://www.pharmacies-de-garde.ci/liste-des-pharmacies-de-garde-a-abidjan-votre-permanence/" },
  { key: "interieur", label: "pharmacies-de-garde.ci", url: "https://www.pharmacies-de-garde.ci/liste-des-pharmacies-de-garde-a-linterieur-votre-permanence/" },
] as const;
export const PHARMACY_SOURCE = PHARMACY_SOURCES[0];

const SMALL = new Set(["de", "du", "des", "la", "le", "les", "et", "d", "l", "au", "aux", "en"]);
/**
 * "PHARMACIE DE L'INDENIE" → "Pharmacie de l'Indenie". The lists are typed in capitals; read in a
 * list of forty they shout. Accents the source left out cannot be guessed, so none are added.
 */
export function pharmacyName(name: string) {
  if (/[a-z]/.test(name)) return name;
  let first = true;
  return name.toLowerCase().replace(/[a-zà-ÿ0-9]+/g, (w, at: number, all: string) => {
    const afterApos = at > 0 && /['’]/.test(all[at - 1]);
    const out = !first && SMALL.has(w) && !afterApos ? w : /^(ii|iii|iv|vi|vii|viii|ix|xi|pk|cie|chu|sicogi|sogefiha)$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1);
    first = false;
    return out;
  });
}

/** Opens the maps app on a search for the pharmacy (the lists give no address, the maps know most). */
export function directionsHref(p: Pick<Pharmacy, "name" | "zone">) {
  const town = p.zone.split(/\s+[-+]\s+/)[0];
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${pharmacyName(p.name)}, ${pharmacyName(town)}, Côte d'Ivoire`)}`;
}

/** "07 78 68 11 74" → "+2250778681174" for tel: links. */
export function telHref(n: string) {
  const d = n.replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return `tel:${d}`;
  if (d.length === 10) return `tel:+225${d}`;
  return `tel:${d}`;
}
