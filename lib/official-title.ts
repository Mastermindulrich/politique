// Officials' titles and roles come from the directory (data/officials/*.json) in French.
// English readers get them in English: fixed titles by exact match, the rest by pattern.
// Place names stay as they are (they are proper names), and anything we don't recognise
// is shown unchanged rather than half-translated.
import type { Lang } from "@/lib/content";

const EXACT: Record<string, string> = {
  "Président de la République": "President of the Republic",
  "Vice-Président de la République": "Vice-President of the Republic",
  "Premier Ministre, Chef du Gouvernement": "Prime Minister, Head of Government",
  "Premier Ministre": "Prime Minister",
  "Président de l'Assemblée nationale": "Speaker of the National Assembly",
  "Présidente de l'Assemblée nationale": "Speaker of the National Assembly",
  "Président du Sénat": "President of the Senate",
  "Présidente du Sénat": "President of the Senate",
  "Sénateur": "Senator",
  "Sénatrice": "Senator",
  "Préfet de région": "Regional prefect",
  "Préfète de région": "Regional prefect",
  "Garde des Sceaux, Ministre de la Justice et des Droits de l'Homme": "Keeper of the Seals, Minister of Justice and Human Rights",
  "Porte-parole du Gouvernement": "Government Spokesperson",
  "Porte-parole adjoint du Gouvernement": "Deputy Government Spokesperson",
  // Parliament offices (roles)
  "Vice-Président de l'Assemblée nationale": "Deputy Speaker of the National Assembly",
  "Vice-Présidente de l'Assemblée nationale": "Deputy Speaker of the National Assembly",
  "Secrétaire de l'Assemblée nationale": "Secretary of the National Assembly",
  "Questeur de l'Assemblée nationale": "Quaestor of the National Assembly",
  "Questeure de l'Assemblée nationale": "Quaestor of the National Assembly",
  "Vice-président du Sénat": "Vice-President of the Senate",
  "Vice-présidente du Sénat": "Vice-President of the Senate",
  "Secrétaire du Sénat": "Secretary of the Senate",
  "Questeur du Sénat": "Quaestor of the Senate",
  "Questeure du Sénat": "Quaestor of the Senate",
};

// Ministries: the part after "Ministre de/du/des …", translated piece by piece.
const PORTFOLIOS: Record<string, string> = {
  "la Défense": "Defence",
  "la Fonction publique et de la Modernisation de l'Administration": "Public Service and Modernisation of the Administration",
  "Affaires étrangères et de la Coopération internationale": "Foreign Affairs and International Cooperation",
  "Affaires étrangères": "Foreign Affairs",
  "la Justice et des Droits de l'Homme": "Justice and Human Rights",
  "l'Intérieur et de la Sécurité": "the Interior and Security",
  "l'Économie, des Finances et du Budget": "Economy, Finance and Budget",
  "Mines, du Pétrole et de l'Énergie": "Mines, Petroleum and Energy",
  "l'Agriculture, du Développement rural et des Productions vivrières": "Agriculture, Rural Development and Food Production",
  "l'Agriculture": "Agriculture",
  "Transports et des Affaires maritimes": "Transport and Maritime Affairs",
  "l'Hydraulique, de l'Assainissement et de la Salubrité": "Water Supply, Sanitation and Public Cleanliness",
  "la Promotion de la Jeunesse, de l'Insertion professionnelle et du Service civique": "Youth Promotion, Professional Integration and Civic Service",
  "la Santé, de l'Hygiène publique et de la Couverture maladie universelle": "Health, Public Hygiene and Universal Health Coverage",
  "l'Urbanisme, du Logement et du Cadre de vie": "Urban Planning, Housing and Living Environment",
  "Ressources animales et halieutiques": "Animal and Fishery Resources",
  "Portefeuille de l'État et des Entreprises publiques": "State Portfolio and Public Enterprises",
  "la Communication": "Communication",
  "Eaux et Forêts": "Water and Forests",
  "Commerce, de l'Industrie et de l'Artisanat": "Trade, Industry and Crafts",
  "Tourisme et des Loisirs": "Tourism and Leisure",
  "Plan et du Développement": "Planning and Development",
  "l'Enseignement supérieur et de la Recherche scientifique": "Higher Education and Scientific Research",
  "l'Emploi, de la Protection sociale et de la Formation professionnelle": "Employment, Social Protection and Vocational Training",
  "l'Éducation nationale, de l'Alphabétisation et de l'Enseignement technique": "National Education, Literacy and Technical Education",
  "l'Éducation nationale": "National Education",
  "Infrastructures et de l'Entretien routier": "Infrastructure and Road Maintenance",
  "la Cohésion nationale, de la Solidarité et de la Lutte contre la pauvreté": "National Cohesion, Solidarity and the Fight against Poverty",
  "la Transition numérique et de l'Innovation technologique": "Digital Transition and Technological Innovation",
  "la Femme, de la Famille et de l'Enfant": "Women, Family and Children",
  "la Culture et de la Francophonie": "Culture and La Francophonie",
  "Sports": "Sports",
  "l'Environnement et de la Transition écologique": "Environment and Ecological Transition",
};

// "chargé de …" in delegate ministers' titles.
const IN_CHARGE: Record<string, string> = {
  "Affaires maritimes": "Maritime Affairs",
  "l'Intégration africaine et des Ivoiriens de l'extérieur": "African Integration and Ivorians Abroad",
  "l'Enseignement technique": "Technical Education",
  "Productions vivrières": "Food Production",
};

const COMMISSIONS: Record<string, string> = {
  "la recherche, de la science, de la technologie et de l'environnement": "Research, Science, Technology and Environment",
  "d'évaluation des politiques publiques": "Public Policy Evaluation",
  "affaires économiques et financières": "Economic and Financial Affairs",
  "affaires sociales et culturelles": "Social and Cultural Affairs",
  "relations extérieures et des Ivoiriens établis hors de Côte d'Ivoire": "External Relations and Ivorians Living Abroad",
  "la sécurité et de la défense": "Security and Defence",
  "affaires générales, institutionnelles et des collectivités territoriales": "General and Institutional Affairs and Local Authorities",
};

/** "du Bélier" → "Bélier", "de la Nawa" → "Nawa", "d'Aboisso" → "Aboisso", "de La Mé" → "La Mé". */
function place(s: string) {
  return s.trim().replace(/^(de la |de l'|de l’|du |des |de |d'|d’)/, "");
}

function ministry(rest: string): string | null {
  // rest is what follows "Ministre " : "de l'Intérieur…", "des Sports", "du Plan…"
  const m = rest.match(/^(de la |de l'|du |des |de |d')(.+)$/);
  if (!m) return null;
  const key = m[1] === "de la " ? `la ${m[2]}` : m[1] === "de l'" ? `l'${m[2]}` : m[2];
  return PORTFOLIOS[key] ?? null;
}

function one(part: string): string | null {
  const s = part.trim();
  if (EXACT[s]) return EXACT[s];
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^Députée? de la circonscription n° ?(\d+)$/))) return `MP for constituency no. ${m[1]}`;
  if ((m = s.match(/^Députée? (?:de |d'|du |des )(.+)$/))) return `MP for ${m[1]}`;
  if ((m = s.match(/^Sénat(?:eur|rice) (?:de |d'|du |des )(.+)$/))) return `Senator for ${m[1]}`;
  if ((m = s.match(/^(?:Maire|Mairesse) (.+)$/))) return `Mayor of ${place(m[1]) === "Plateau" ? "Le Plateau" : place(m[1])}`;
  if ((m = s.match(/^Sous-préf(?:et|ète) ([^,]+)$/))) return `Sub-prefect of ${place(m[1])}`;
  if ((m = s.match(/^[Pp]réf(?:et|ète) de région ([^,]+)$/))) return `Prefect of the ${place(m[1])} region`;
  if ((m = s.match(/^[Pp]réf(?:et|ète) du département ([^,]+)$/))) return `Prefect of the ${place(m[1])} department`;
  if ((m = s.match(/^Présidente? du Conseil régional (.+)$/))) return `President of the ${place(m[1])} Regional Council`;
  if ((m = s.match(/^Ministre-Gouverneur du District autonome (.+)$/))) return `Minister-Governor of the ${place(m[1])} Autonomous District`;
  if ((m = s.match(/^Gouverneur du District (?:autonome )?(.+)$/))) return `Governor of the ${place(m[1])} District`;
  if ((m = s.match(/^Présidente? de la Commission (?:des |de la |de l'|d')?(.+)$/))) {
    const k = Object.keys(COMMISSIONS).find((c) => c === m![1] || c.endsWith(m![1]) || m![1].endsWith(c));
    return k ? `Chair of the ${COMMISSIONS[k]} Committee` : null;
  }
  if ((m = s.match(/^Présidente? du groupe parlementaire (.+?)( au Sénat)?$/))) return `Leader of the ${m[1]} parliamentary group${m[2] ? " in the Senate" : ""}`;
  if (s === "Vice-Premier Ministre") return "Deputy Prime Minister";
  if (s === "Ministre d'État") return "Minister of State";
  if ((m = s.match(/^Ministre délégué(?:e)? auprès du (.+?), chargée? (?:de la |de l'|des |du |de )?(.+)$/))) {
    const what = IN_CHARGE[m[2]] ?? IN_CHARGE[`l'${m[2]}`];
    if (!what) return null;
    return `Minister Delegate for ${what}`;
  }
  if ((m = s.match(/^Ministre (.+)$/))) {
    const p = ministry(m[1]);
    return p ? `Minister of ${p}` : null;
  }
  return null;
}

/** An official's title or role, in the reader's language. French stays as written. */
export function officialTitle(title: string, lang: Lang): string;
export function officialTitle(title: string | null | undefined, lang: Lang): string | null;
export function officialTitle(title: string | null | undefined, lang: Lang): string | null {
  if (!title || lang !== "en") return title ?? null;
  const whole = one(title);
  if (whole) return whole;
  // "Ministre d'État, Ministre de …", "Préfet de région du X, préfet du département de Y", "…, Porte-parole …"
  const parts = title.split(/, (?=[A-ZÉ]|préf)/);
  // keep "Ministre délégué auprès du Ministre d'État, Ministre des Affaires étrangères, chargé de …" whole
  if (/^Ministre délégué/.test(title)) {
    const m = title.match(/chargée? (?:de la |de l'|des |du |de )?(.+)$/);
    const what = m && (IN_CHARGE[m[1]] ?? IN_CHARGE[`l'${m[1]}`]);
    return what ? `Minister Delegate for ${what}` : title;
  }
  if (parts.length > 1) {
    const done = parts.map(one);
    if (done.every(Boolean)) return done.map((d, i) => (i > 0 && d!.startsWith("Prefect") ? `p${d!.slice(1)}` : d)).join(", ");
  }
  return title;
}

const NOTES: Record<string, string> = {
  "Le maire élu en 2023 est décédé ; l'intérim n'est pas encore publié.": "The mayor elected in 2023 has died; the acting mayor has not been announced yet.",
};

/** The directory's short notes on an office (vacancies, interim). */
export function officialNote(note: string | null | undefined, lang: Lang) {
  if (!note || lang !== "en") return note ?? null;
  return NOTES[note] ?? note;
}

const SOURCES: Record<string, string> = {
  "Ministère de l'Intérieur et de la Sécurité (E-CONSEIL), conseils municipaux, mandature 2023-2028, mise à jour du 14/07/2026": "Ministry of the Interior and Security (E-CONSEIL), municipal councils, 2023-2028 term, updated 14/07/2026",
  "Ministère de l'Intérieur et de la Sécurité (E-CONSEIL), conseils régionaux, mandature 2023-2028, mise à jour du 05/04/2026": "Ministry of the Interior and Security (E-CONSEIL), regional councils, 2023-2028 term, updated 05/04/2026",
  "Site officiel du Sénat de Côte d'Ivoire, législature 2023-2028": "Official website of the Senate of Côte d'Ivoire, 2023-2028 term",
  "Décrets de nomination du corps préfectoral (préfets de région, préfets de département, sous-préfets), mouvement publié le 10 mars 2026. Seuls les postes pourvus par ce mouvement figurent ici.": "Appointment decrees for the prefectoral corps (regional prefects, department prefects, sub-prefects), published on 10 March 2026. Only the posts filled by these decrees are listed here.",
  "Agence ivoirienne de presse, 26 janvier 2026 : seuls les gouverneurs des districts autonomes d'Abidjan et de Yamoussoukro restent en fonction après la suppression des districts de l'intérieur (7 janvier 2026)": "Ivorian Press Agency, 26 January 2026: only the governors of the Abidjan and Yamoussoukro autonomous districts remain in office after the inland districts were abolished (7 January 2026)",
  "Portail officiel du Gouvernement, Gouvernement Robert Beugré Mambé du 23 janvier 2026": "Official Government portal, Robert Beugré Mambé Government of 23 January 2026",
  "Assemblée nationale (liste des députés et bureau, mandature 2025-2030), données publiées par le Ministère de l'Intérieur via viepublique.ci, mise à jour du 05/04/2026": "National Assembly (list of MPs and bureau, 2025-2030 term), data published by the Ministry of the Interior via viepublique.ci, updated 05/04/2026",
};

/** Where the directory got an office from, in the reader's language. */
export function officialSource(label: string | null | undefined, lang: Lang) {
  if (!label || lang !== "en") return label ?? null;
  return SOURCES[label] ?? label;
}
