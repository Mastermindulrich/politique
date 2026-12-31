// Reading job boards into our offers. Pure functions, no network: lib/jobs-import.ts fetches and stores.
//
// Emploi.ci (robots.txt, 2026-12-07): "Content-Signal: search=yes, use=reference", crawl-delay 10.
// So we keep what an index may keep, and send people to the board to apply:
//  title, employer, towns, contract, studies, experience, date, a short excerpt, and the link.
// Never the full text, never the employer's contact details.

import { communes, slugify } from "@/lib/ci-geo";

export const EMPLOI_CI = {
  label: "Emploi.ci",
  list: "https://www.emploi.ci/recherche-jobs-cote-ivoire",
  applyHow: "Candidature en ligne sur Emploi.ci : bouton « Postuler », CV en PDF ou Word. Aucun frais à payer.",
} as const;

// Educarriere (emploi.educarriere.ci, 2026-12-09): no robots.txt, so nothing is restricted; we keep the
// same index rules as for Emploi.ci. Its cards carry title, employer, place, contract, date and deadline,
// but no excerpt, so the description is a line of ours.
// Its "page/all" list ignores ?page=N (the pager is drawn by script), but the list behind it,
// index.php/emploi-accueil?page=N, is plain HTML: ~61 pages of 32 cards, each offer shown twice, about
// 970 open offers in all (2026-12-10).
export const EDUCARRIERE = {
  label: "Educarriere",
  list: "https://emploi.educarriere.ci/index.php/emploi-accueil",
  applyHow: "Candidature sur Educarriere : ouvrir l'offre et suivre la procédure donnée par l'employeur. Aucun frais à payer.",
} as const;

export type ImportedJob = {
  external_id: string;
  kind: "emploi" | "stage";
  title: string;
  organisation: string;
  source_url: string;
  url: string;
  description: string;
  education: string | null;
  experience: string | null;
  contract: string | null;
  place: string | null;
  commune_id: number | null;
  areas: number[] | null;
  published_on: string | null;
  /** Closing date when the board shows one (Educarriere does on every card). */
  deadline?: string | null;
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ocirc: "ô", ecirc: "ê", hellip: "…" };
export function decode(s: string) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
const text = (s: string) => decode(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** A short excerpt, cut on a word, as an index may show. */
export function excerpt(s: string, max = 240) {
  const t = s.replace(/\.\.\.\s*$/, "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 30)).replace(/[\s,;:.–-]+$/, "")}…`;
}

const ABIDJAN = communes.filter((c) => c.departmentId === 1).map((c) => c.id);
const BY_SLUG = new Map(communes.map((c) => [slugify(c.name), c.id]));
// Spellings the boards use for our communes.
const ALIASES: Record<string, string> = { "san-pedro": "san-pedro", "grand-bassam": "grand-bassam", "yamoussoukro": "yamoussoukro", "assinie": "assinie-mafia" };

/**
 * The board's "Région de" list ("Abidjan - Bouaflé - Bouaké & Yamoussoukro") as our communes.
 * One town: commune_id. Several (or Abidjan's 13 communes): areas. None we know: whole country.
 */
export function placeFor(raw: string | null): Pick<ImportedJob, "place" | "commune_id" | "areas"> {
  if (!raw) return { place: null, commune_id: null, areas: null };
  const names = raw.split(/\s+-\s+|\s*&\s*|\s*,\s*/).map((s) => s.trim()).filter(Boolean);
  const ids = new Set<number>();
  let abroad = false;
  for (const n of names) {
    const s = slugify(n);
    if (s === "abidjan") ABIDJAN.forEach((id) => ids.add(id));
    else if (s === "international" || s === "etranger") abroad = true;
    else {
      const id = BY_SLUG.get(ALIASES[s] ?? s);
      if (id) ids.add(id);
    }
  }
  const place = names.join(", ").slice(0, 160) || null;
  // "Toute la Côte d'Ivoire", a long list of regions, or abroad: shown to everyone.
  if (ids.size === 0 || names.length >= 8 || abroad) return { place, commune_id: null, areas: null };
  if (ids.size === 1) return { place, commune_id: [...ids][0], areas: null };
  return { place, commune_id: null, areas: [...ids].sort((a, b) => a - b) };
}

/** An internship when the title says so, or when the board offers nothing but an internship. */
/**
 * Boards end titles with the town ("Comptable Senior - Abidjan", "Superviseur Terrain - Yopougon",
 * "Commercial Terrain H/F - Abidjan Cocody Danga"). The town is shown apart, so the title loses it,
 * and when it names one commune of Abidjan the offer is filed under that commune.
 */
export function splitTitle(raw: string, where: Pick<ImportedJob, "place" | "commune_id" | "areas">) {
  const cut = raw.lastIndexOf(" - ");
  if (cut < 5) return { title: raw, ...where };
  const tail = raw.slice(cut + 3).trim();
  const words = tail.split(/[\s,()/]+/).filter(Boolean);
  const town = (w: string) => { const k = slugify(w); return k === "abidjan" || BY_SLUG.has(ALIASES[k] ?? k) || k === "yopougoun"; };
  // Also two-word towns: "San Pedro", "Grand Bassam".
  const first = words.length ? town(words[0]) || (words.length > 1 && town(`${words[0]}-${words[1]}`)) : false;
  if (!first || tail.length > 60) return { title: raw, ...where };
  const title = raw.slice(0, cut).trim();
  if (title.length < 5) return { title: raw, ...where };
  const inAbidjan = new Set(ABIDJAN);
  const onlyAbidjan = where.areas?.length === ABIDJAN.length && where.areas.every((id) => inAbidjan.has(id));
  // "Plombier - Grand Bassam", listed under the Abidjan region: the title names the real town.
  const whole = BY_SLUG.get(slugify(tail));
  if (onlyAbidjan && whole) return { title, place: tail, commune_id: whole, areas: null };
  // Communes named in the tail, two-word ones included ("Port Bouet"). "Port-Bouët 2" is a quarter of Yopougon.
  const parts = slugify(tail).replace(/port-bouet-2\b/g, "yopougon").replace(/yopougoun/g, "yopougon").split("-").filter(Boolean);
  const named = [...new Set(parts.flatMap((w, i) => [BY_SLUG.get(w), BY_SLUG.get(`${w}-${parts[i + 1]}`)]).filter((id): id is number => Boolean(id) && inAbidjan.has(id!)))];
  if (onlyAbidjan && named.length === 1) return { title, place: tail.slice(0, 160), commune_id: named[0], areas: null };
  return { title, ...where, place: onlyAbidjan && words.length > 1 ? tail.slice(0, 160) : where.place };
}

const short = (s: string | null) => (s ? s.replace(/Expérience\s+/g, "").replace(/^entre/, "Entre").replace(/^./, (c) => c.toUpperCase()) : s);

export function kindFor(title: string, contract: string | null): ImportedJob["kind"] {
  if (/\b(stage|stagiaire|internship|intern)\b/i.test(title)) return "stage";
  const kinds = (contract ?? "").split(/\s*(?:,|&)\s*/).filter(Boolean);
  return kinds.length > 0 && kinds.every((k) => /^(stage|alternance)$/i.test(k)) ? "stage" : "emploi";
}

/** Text of a card's excerpt: some employers paste a mail with its style sheet; drop it. */
export function cleanExcerpt(html: string) {
  const t = text(html.replace(/<style[\s\S]*?<\/style>/gi, " "));
  return t.replace(/^(?:[^{}]{0,80}\{[^}]*\}\s*)+/, "").trim();
}

const EMPLOI_CI_LINK = /<h3><a href="(https:\/\/www\.emploi\.ci\/offre-emploi-cote-ivoire\/[^"]+-(\d+))"[^>]*>([\s\S]*?)<\/a><\/h3>/;
const emploiCiCardList = (html: string) => html.split(/<div class="card card-job[^"]*"/).slice(1);

/**
 * How many offers the page shows, the ones we leave out included. This, not the number we keep, tells
 * whether the page could be read: on 2026-12-31 the board put 21 CV pools on top of its first page,
 * four offers were left after our own filter, and the day's reading was wrongly given up.
 */
export const emploiCiCards = (html: string) => emploiCiCardList(html).filter((c) => EMPLOI_CI_LINK.test(c)).length;

/** A page with fewer offers than this is not a listing (a full one has 25). */
export const MIN_CARDS = 5;

/**
 * Newest-first reading: nothing new can follow a page whose offers we already have. A page our filter
 * left (nearly) empty proves nothing, so the reading goes on.
 */
export const caughtUp = (list: Pick<ImportedJob, "external_id">[], have: Set<string>) =>
  list.length >= MIN_CARDS && list.every((j) => have.has(j.external_id));

/** Every offer card of an Emploi.ci listing page. */
export function parseEmploiCiList(html: string): ImportedJob[] {
  const out: ImportedJob[] = [];
  for (const card of emploiCiCardList(html)) {
    const link = card.match(EMPLOI_CI_LINK);
    if (!link) continue;
    const [, url, id, rawTitle] = link;
    const org = card.match(/class="card-job-company[^"]*"[^>]*>([\s\S]*?)<\/a>/)?.[1];
    const desc = card.match(/<div class="card-job-description">\s*<p>([\s\S]*?)<\/p>/)?.[1] ?? "";
    const field = (label: RegExp) => {
      const li = [...card.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1]).find((s) => label.test(text(s)));
      const v = li?.match(/<strong>([\s\S]*?)<\/strong>/)?.[1];
      return v ? text(v).slice(0, 120) : null;
    };
    const date = card.match(/<time datetime="(\d{4}-\d{2}-\d{2})"/)?.[1] ?? null;
    const fullTitle = text(rawTitle).slice(0, 160);
    const organisation = (org ? text(org) : "").slice(0, 160) || "Employeur non précisé";
    if (fullTitle.length < 5) continue;
    const contract = field(/^Contrat propos/i);
    const region = field(/^Région de/i);
    // Offers only abroad (France, Djibouti...) are left out: not what members come for, and the usual bait of job scams.
    if (region && /^international$/i.test(region.trim())) continue;
    // CV pools ("profiles / CVs to share with our clients", "afin d'anticiper") have no real post behind them.
    if (isTalentPool(text(desc))) continue;
    out.push({
      external_id: `emploi.ci:${id}`,
      kind: kindFor(fullTitle, contract),
      organisation,
      source_url: url,
      url,
      description: excerpt(cleanExcerpt(desc)),
      education: field(/^Niveau d.études/i),
      experience: short(field(/^Niveau d.expérience/i)),
      contract: contract ? contract.slice(0, 80) : null,
      ...splitTitle(fullTitle, placeFor(region)),
      published_on: date,
    });
  }
  return out;
}

/** A call for CVs kept for later needs, not a job that is open now. */
export const isTalentPool = (s: string) =>
  /profil(?:e)?s?\s*\/\s*CVs?\b[^.]{0,80}\b(?:clients?|transmettre|share|pass on)/i.test(s) || /afin d.anticiper/i.test(s);

/** Number of listing pages, read from the pager ("?page=22" is the 23rd). */
export function emploiCiPages(html: string) {
  const nums = [...html.matchAll(/recherche-jobs-cote-ivoire\?page=(\d+)/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) + 1 : 1;
}

/** "COMPTABLE SENIOR (H/F" as "Comptable senior (H/F)": boards shout and sometimes lose a bracket. */
export function tidyTitle(raw: string) {
  let t = raw.replace(/\s+/g, " ").trim();
  if (!/[a-zà-ÿ]/.test(t)) t = t.toLowerCase().replace(/\b(h\/f|f\/h)\b/g, (m) => m.toUpperCase());
  const open = (t.match(/\(/g) ?? []).length - (t.match(/\)/g) ?? []).length;
  if (open > 0) t += ")".repeat(open);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * A free-text place ("Cocody riviera 4", "Abidjan, Zone Industrielle de Yopougon", "BONOUA", "CI") as our
 * communes: the first commune named wins; Abidjan alone is its 13 communes; nothing known is the whole country.
 */
/** Abidjan neighbourhoods the boards name instead of the commune. */
const QUARTERS: Record<string, string> = {
  angre: "cocody", riviera: "cocody", "deux-plateaux": "cocody", "2-plateaux": "cocody", palmeraie: "cocody", "saint-jean": "cocody",
  "zone-4": "marcory", bietry: "marcory", vridi: "port-bouet", niangon: "yopougon", siporex: "yopougon", "williamsville": "adjame",
};

export function placeInText(raw: string | null): Pick<ImportedJob, "place" | "commune_id" | "areas"> {
  const place = raw ? raw.replace(/\s+/g, " ").trim().slice(0, 160) || null : null;
  if (!place) return { place: null, commune_id: null, areas: null };
  const words = slugify(place).split("-").filter(Boolean);
  const quarter = words.map((w, i) => QUARTERS[`${w}-${words[i + 1]}`] ?? QUARTERS[w]).find(Boolean);
  if (quarter) { const id = BY_SLUG.get(quarter); if (id) return { place, commune_id: id, areas: null }; }
  let abidjan = false;
  for (let i = 0; i < words.length; i++) {
    for (const k of [`${words[i]}-${words[i + 1]}-${words[i + 2]}`, `${words[i]}-${words[i + 1]}`, words[i]]) {
      if (k.includes("undefined")) continue;
      if (k === "abidjan") { abidjan = true; continue; }
      const id = BY_SLUG.get(ALIASES[k] ?? k);
      if (id) return { place, commune_id: id, areas: null };
    }
  }
  return abidjan ? { place, commune_id: null, areas: [...ABIDJAN] } : { place, commune_id: null, areas: null };
}

// Countries and foreign capitals boards write in their place field ("BENIN", "GUINEE CONAKRY",
// "LISBONNE PORTUGAL", "Libreville"). Offers only there are left out, as on Emploi.ci: not what
// members come for, and the usual bait of job scams.
const ABROAD = /\b(france|paris|canada|qu[ée]bec|belgique|suisse|portugal|lisbonne|espagne|italie|allemagne|maroc|tunisie|alg[ée]rie|s[ée]n[ée]gal|dakar|mali|bamako|burkina|ouagadougou|niger|niamey|guin[ée]e|conakry|b[ée]nin|cotonou|togo|lom[ée]|ghana|accra|nigeria|lagos|lib[ée]ria|sierra leone|cameroun|douala|yaound[ée]|gabon|libreville|congo|kinshasa|brazzaville|rdc|tchad|centrafrique|djibouti|mauritanie|rwanda|kenya|dubai|duba[iï]|qatar|doha|arabie|[ée]mirats|usa|[ée]tats-unis|chine|international|[ée]tranger)\b/i;

/** A place naming only a foreign country or city (no commune of ours found in it). */
export const isAbroad = (p: Pick<ImportedJob, "place" | "commune_id" | "areas">) =>
  !!p.place && !p.commune_id && !p.areas && ABROAD.test(p.place);

const frDate = (s: string | undefined) => {
  const m = s?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

/** Every offer card ("ej-card") of an Educarriere listing page. Featured tiles at the top are left out. */
export function parseEducarriereList(html: string): ImportedJob[] {
  const out: ImportedJob[] = [];
  const done = new Set<string>();
  for (const card of html.split(/<div class="ej-card"/).slice(1)) {
    const link = card.match(/<a href="(https:\/\/emploi\.educarriere\.ci\/offre-(\d+)-[^"]+\.html)"[^>]*class="ej-poste"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const [, url, id, rawTitle] = link;
    // The list shows every offer twice.
    if (done.has(id)) continue;
    done.add(id);
    const title = tidyTitle(text(rawTitle).replace(/\\+/g, "").replace(/\.\.\.$/, "…")).slice(0, 160);
    if (title.length < 3) continue;
    // The board stores some names with escaped quotes ("COTE D\\\\'IVOIRE").
    const organisation = text(card.match(/class="ej-societe"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "").replace(/\\+/g, "").slice(0, 160) || "Employeur non précisé";
    const where = text(card.match(/fa-map-marker[^>]*><\/i>([\s\S]*?)<\/span>/)?.[1] ?? "") || null;
    const tag = text(card.match(/class="ej-tag[^"]*"[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "");
    const contract = tag.replace(/^Emploi\s*/i, "").trim() || null;
    const published = frDate(card.match(/Publié le\s*([\d/]+)/)?.[1]);
    const deadline = frDate(card.match(/class="ej-expire[^"]*"[\s\S]*?(\d{2}\/\d{2}\/\d{4})/)?.[1]);
    const placed = placeInText(where);
    const kind = /^stage/i.test(tag) ? "stage" : kindFor(title, contract);
    if (isAbroad(placed)) continue;
    out.push({
      external_id: `educarriere:${id}`,
      kind,
      title,
      organisation,
      source_url: url,
      url,
      description: excerpt(`${organisation} ${kind === "stage" ? "propose un stage" : "recrute"} : ${title}${placed.place && placed.place !== "CI" ? `, ${placed.place}` : ""}. Missions, profil demandé et façon de postuler : voir l'annonce sur Educarriere.`, 300),
      education: null,
      experience: null,
      contract: contract ? contract.slice(0, 80) : null,
      ...placed,
      published_on: published,
      deadline,
    });
  }
  return out;
}

export const educarriereUrl = (n: number) => (n > 1 ? `${EDUCARRIERE.list}?page=${n}` : EDUCARRIERE.list);

/** Number of Educarriere listing pages ("Page 1 sur 61"). */
export function educarrierePages(html: string) {
  const m = html.match(/Page\s*<span[^>]*>\s*\d+\s*<\/span>\s*sur\s*(\d+)/);
  return m ? Number(m[1]) : 1;
}

// Agence Emploi Jeunes (agenceemploijeunes.ci, the state's youth employment agency, 2026-12-10): robots.txt
// allows everything. Its list (12 offers a page, ~18 pages) carries its data as JSON in the page
// (data-page): reference, title, employer, contract, studies, place, dates and number of posts.
// Applying is free, with an AEJ account, on the offer's page.
export const AEJ = {
  label: "Agence Emploi Jeunes (AEJ)",
  list: "https://agenceemploijeunes.ci/offres-emploi?show_all=1",
  applyHow: "Candidature sur le site de l'Agence Emploi Jeunes : créer un compte AEJ (gratuit), ouvrir l'offre et cliquer sur « Postuler ». Aucun frais à payer.",
} as const;
export const aejUrl = (n: number) => (n > 1 ? `${AEJ.list}&page=${n}` : AEJ.list);

type AejOffer = {
  reference?: string | number; slug?: string; titre?: string | number; entreprise?: string | null; type_contrat?: string | null; secteur?: string | null;
  niveau_etude?: string | number | null; experience?: string | number | null; localisation?: string | null; date_publication?: string | null;
  date_fin?: string | null; nombre_places?: number | null;
};

/** AEJ fields come as text, numbers or null ("experience": 2). */
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v)).trim();
const isoDay = (s: string | null | undefined) => (s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/** "2" years as "2 ans d'expérience"; text kept as given. */
function experienceLine(v: unknown) {
  const t = str(v);
  if (!t || t === "0") return null;
  if (/^\d+$/.test(t)) return `${t} an${t === "1" ? "" : "s"} d'expérience`;
  return t.slice(0, 120);
}

/** The offers of one AEJ list page, and how many pages the list has. */
export function parseAejList(html: string): { jobs: ImportedJob[]; pages: number } {
  const raw = html.match(/data-page="([^"]*)"/)?.[1];
  if (!raw) return { jobs: [], pages: 0 };
  let offres: { data?: AejOffer[]; last_page?: number } | undefined;
  try { offres = JSON.parse(decode(raw))?.props?.offres; } catch { return { jobs: [], pages: 0 }; }
  const jobs: ImportedJob[] = [];
  for (const o of offres?.data ?? []) {
    const ref = str(o.reference) || str(o.slug);
    const title = tidyTitle(str(o.titre)).slice(0, 160);
    if (!ref || title.length < 3) continue;
    const url = `https://agenceemploijeunes.ci/offres-emploi/${encodeURIComponent(ref)}`;
    const contract = str(o.type_contrat) || null;
    const named = str(o.entreprise);
    // A third of the offers keep the employer's name for the agency: they stay, said as such.
    const organisation = (named && !/^entreprise confidentielle$/i.test(named) ? named : "Entreprise confidentielle (via l'AEJ)").slice(0, 160);
    const placed = placeInText(str(o.localisation) || null);
    if (isAbroad(placed)) continue;
    const kind = /stage/i.test(contract ?? "") ? "stage" : kindFor(title, contract);
    const posts = o.nombre_places && o.nombre_places > 1 ? ` (${o.nombre_places} postes)` : "";
    jobs.push({
      external_id: `web:aej-${ref.toLowerCase()}`,
      kind,
      title,
      organisation,
      source_url: url,
      url,
      description: excerpt(`${organisation} ${kind === "stage" ? "propose un stage" : "recrute"} via l'Agence Emploi Jeunes : ${title}${posts}${placed.place ? `, ${placed.place}` : ""}${str(o.secteur) ? `. Secteur : ${str(o.secteur).toLowerCase()}` : ""}. Détails et candidature sur le site de l'AEJ.`, 300),
      education: str(o.niveau_etude).slice(0, 120) || null,
      experience: experienceLine(o.experience),
      contract: contract ? contract.slice(0, 80) : null,
      ...placed,
      published_on: isoDay(str(o.date_publication)),
      deadline: isoDay(str(o.date_fin)),
    });
  }
  return { jobs, pages: offres?.last_page ?? 1 };
}

/** Same offer posted on two boards: same title and employer, case and accents aside. */
export const sameOfferKey = (title: string, organisation: string) => `${slugify(title)}|${slugify(organisation)}`;

type RepeatFields = Pick<ImportedJob, "title" | "organisation" | "description" | "place" | "contract" | "education" | "experience" | "published_on" | "deadline">;
export type OpenAd = RepeatFields & { external_id: string };

/** Employers the boards do not name: two of their ads may be two jobs, so the closing date must match too. */
const UNNAMED = /^(une|entreprise confidentielle)\b/i;

/** Two ads of one board with this same key read exactly alike: one job, posted twice. */
export const repeatKey = (j: RepeatFields) =>
  [j.title, j.organisation, j.place, j.contract, j.education, j.experience, j.description, UNNAMED.test(j.organisation) ? j.deadline : ""].map((v) => slugify(v ?? "")).join("|");

/**
 * Employers post an ad again to bring it back to the top, or twice by mistake. Like on Indeed, one job
 * is listed once: a newer copy takes the place of the offer already here (`moved`: same offer, same
 * saves and applications, new link and dates), any other copy is left out.
 */
export function foldRepeats(fresh: ImportedJob[], open: OpenAd[]): { add: ImportedJob[]; moved: { from: string; to: ImportedJob }[] } {
  const day = (j: { published_on: string | null }) => j.published_on ?? "";
  const held = new Map<string, OpenAd | null>();
  for (const o of open) {
    const k = repeatKey(o);
    const was = held.get(k);
    if (!was || day(o) > day(was)) held.set(k, o);
  }
  const add: ImportedJob[] = [];
  const moved: { from: string; to: ImportedJob }[] = [];
  for (const j of [...fresh].sort((a, b) => day(b).localeCompare(day(a)))) {
    const k = repeatKey(j);
    const was = held.get(k);
    if (was === undefined) add.push(j);
    else if (was && day(j) > day(was)) moved.push({ from: was.external_id, to: j });
    else continue;
    held.set(k, null); // the newest copy is in: every other one is a repeat
  }
  return { add, moved };
}
