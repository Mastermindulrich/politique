// English text of the "Démarches" guides (lib/demarches.ts). Same facts, same order of lists:
// when a French entry changes, change its English twin here too. Organisation and platform
// names stay as they are officially written (ONECI, CEI, CNAM...), with an English gloss.

import type { Demarche } from "@/lib/demarches";

type En = {
  title: string;
  summary: string;
  urlLabel: string;
  organisme: string;
  pieces?: string[];
  cost?: string;
  delay?: string;
  where?: string;
  steps?: string[];
  /** Labels of `links`, in the same order. */
  links?: string[];
  note?: string;
};

const ON_EJUSTICE = "Apply on e-justice.ci";
const EJUSTICE = "Ministry of Justice (e-justice platform)";
const OFFICIAL = "Official page";
const LA_POSTE = "Order online through La Poste";

export const DEMARCHES_EN: Record<string, En> = {
  "certificat-nationalite": {
    title: "Certificate of nationality",
    summary: "The document that proves you are Ivorian. It is required for the ID card, the passport, public service exams and many other applications.",
    urlLabel: ON_EJUSTICE,
    organisme: EJUSTICE,
    pieces: [
      "Birth certificate extract",
      "Ivorian through a parent: the ID document of an Ivorian parent",
      "Through adoption: the ID document of the Ivorian adoptive parent and the adoption ruling",
      "Through marriage: the Ivorian spouse's ID document, the marriage certificate or family record book, and the certificate of non-opposition",
      "Through naturalisation: the naturalisation decree (or the page of the Official Journal) and the full transcribed copy of the birth certificate",
    ],
    cost: "2,500 CFA francs + 500 CFA francs service fee",
    steps: [
      "Choose your situation (parentage, adoption, marriage, naturalisation…) and fill in the form.",
      "Attach the documents and pay online.",
      "Track the application with your tracking number.",
      "The certificate is issued in digital form, once; a new copy is requested as a duplicate.",
    ],
    links: ["Track an application", "Frequently asked questions"],
  },
  "casier-judiciaire": {
    title: "Criminal record extract (bulletin no. 3)",
    summary: "The criminal record extract required for a job, a public service exam, standing for election or a visa.",
    urlLabel: ON_EJUSTICE,
    organisme: EJUSTICE,
    pieces: [
      "Birth certificate extract (original); born abroad: in French, legible and legalised by an Ivorian embassy or consulate",
      "Marriage certificate, if you are married",
      "Judgment of legal separation, if any",
    ],
    cost: "2,500 CFA francs + 500 CFA francs service fee (10,000 CFA francs for a foreigner born outside Côte d'Ivoire)",
    steps: [
      "Choose your profile (born in Côte d'Ivoire or abroad, Ivorian or foreign).",
      "Attach the documents and pay online.",
      "The extract is issued in digital form on the platform.",
    ],
    links: ["Track an application"],
  },
  "attestation-authentification": {
    title: "Authentication of a court document",
    summary: "To have a court document (certificate, criminal record, decision) checked as authentic.",
    urlLabel: ON_EJUSTICE,
    organisme: EJUSTICE,
    cost: "From 3,000 CFA francs + 500 CFA francs service fee",
  },
  "carte-identite": {
    title: "National identity card (CNI)",
    summary: "First application, renewal or duplicate: buy the stamp online, then get enrolled at an ONECI centre.",
    urlLabel: "Buy the enrolment stamp",
    organisme: "National Office of Civil Status and Identification (ONECI)",
    pieces: [
      "First application: proof of birth less than 2 years old (extract or full copy)",
      "First application: certificate of nationality less than 2 years old (a copy of a parent's ID card is recommended)",
      "Married woman: full copy or extract showing the marriage, or the marriage certificate",
      "Renewal: the old ID card or a copy, and a birth certificate extract or full copy",
      "Duplicate: certificate of loss, a copy of the lost ID card or any document showing the NNI number, birth certificate extract",
      "In every case: the payment receipt for the stamp",
    ],
    cost: "Enrolment stamp: 5,000 CFA francs",
    steps: [
      "Buy the stamp online (bank card or mobile money).",
      "Go to an ONECI centre with the receipt and the documents.",
      "Track the production of the card online, then collect it with the collection message (ID/BL number).",
    ],
    links: ["Check the status of my ID card", "Find my NNI number", "Official list of documents (PDF)", "Diaspora: appointments and pre-enrolment", "Report a found ID card"],
  },
  passeport: {
    title: "Biometric passport",
    summary: "Pre-enrolment, appointment and payment online, then fingerprints and photo at the office. Valid for five years.",
    urlLabel: "Pre-enrol on monpasseport.ci",
    organisme: "Ministry of the Interior, with SNEDAI",
    pieces: [
      "A recent passport photo",
      "Valid national ID card (original and copy)",
      "Original birth certificate extract",
      "The receipt, appointment confirmation and form received by e-mail after pre-enrolment",
      "Trader: trade register; driver: employment certificate; wife using her husband's name: marriage certificate",
      "Minor: parental authorisation legalised at the town hall and a copy of the parent's ID card",
      "Renewal: the old passport (original and copy)",
    ],
    cost: "40,000 CFA francs",
    delay: "72 hours after approval by the air and border police",
    steps: [
      "Create an account, enter your details and choose an appointment.",
      "Pay online (card, Orange Money, MTN MoMo, Moov, Ecobank Pay).",
      "Go to the chosen office with the documents.",
      "Collect the passport in person, showing the receipt.",
    ],
    links: ["Track my application", "Passport for the diaspora"],
  },
  "carte-resident": {
    title: "Residence card (foreign nationals)",
    summary: "For foreign nationals living in Côte d'Ivoire: online stamp for ECOWAS nationals, online pre-registration for everyone else.",
    urlLabel: "Pre-registration (outside ECOWAS)",
    organisme: "ONECI (National Office of Civil Status and Identification)",
    links: ["ECOWAS residence card stamp", "Temporary residence card", "Sponsorship application"],
  },
  "acte-naissance": {
    title: "Birth, marriage or death certificate (extract or full copy)",
    summary: "Request it from the town hall (or sub-prefecture) where the record was made, or online through La Poste, which mails it to you.",
    urlLabel: LA_POSTE,
    organisme: "Town halls and sub-prefectures; La Poste de Côte d'Ivoire",
    pieces: ["The record's references: number, year, date, name", "Or a copy of the record"],
    cost: "At the town hall: 2,500 CFA francs for a full copy. Through La Poste: 3,500 CFA francs (same region) or 5,000 CFA francs (other region)",
    delay: "48 hours at the town hall; through La Poste, 5 working days (town hall) or 10 (sub-prefecture)",
    where: "The town hall where the record was made",
    note: "Through La Poste, only the person concerned (adult) or their direct parents can order; the certificate arrives by registered express mail.",
    links: ["Official page (town hall)", "Official page (La Poste)"],
  },
  "declarer-naissance": {
    title: "Registering a birth",
    summary: "Every birth is registered at the town hall of the place of birth, within three months. It is free, and it is the child's first right.",
    urlLabel: OFFICIAL,
    organisme: "Town hall of the place of birth",
    pieces: [
      "Birth notice signed by the doctor or midwife, with its registration number",
      "ID document of one parent",
      "The parents' marriage certificate, if any",
    ],
    cost: "Free (the civil status law makes registration compulsory and free)",
    delay: "Within 3 months of the birth",
    where: "Town hall of the place of birth",
  },
  "declarer-deces": {
    title: "Registering a death",
    summary: "To be done at the town hall of the place of death within fifteen days; the death certificate is then needed for the estate and pensions.",
    urlLabel: OFFICIAL,
    organisme: "Town hall of the place of death",
    pieces: ["Official report establishing the death", "ID document of the deceased", "ID card of the person registering the death", "Marriage certificate of the deceased, if any"],
    delay: "Within 15 days of the death",
    where: "Town hall of the place of death",
  },
  mariage: {
    title: "Getting married at the town hall",
    summary: "The application is filed at the town hall of the commune where one of the future spouses lives, between one month and ten days before the date.",
    urlLabel: OFFICIAL,
    organisme: "Town hall where one of the spouses lives",
    pieces: [
      "Birth certificate extract less than 3 months old marked \"issued for marriage\"",
      "Residence certificate less than 6 months old for each spouse",
      "Front-and-back copy of the ID documents of the spouses and of the adult witnesses",
      "One passport photo of each spouse",
      "Widowed or divorced: death certificate of the former spouse, or divorce ruling with certificate of no appeal",
    ],
    note: "Fees vary from one commune to another: ask your town hall.",
  },
  legalisation: {
    title: "Legalising a signature, certifying a copy",
    summary: "At any town hall, or online through La Poste.",
    urlLabel: LA_POSTE,
    organisme: "Any town hall; La Poste de Côte d'Ivoire",
    pieces: ["ID document of the signatory (ID card, passport or residence permit)", "The signed document (translated into French if it is in another language)"],
    cost: "500 CFA franc stamp per copy at the town hall",
    where: "Any town hall",
    links: [OFFICIAL],
  },
  "attestation-domicile": {
    title: "Proof of address (residence certificate)",
    summary: "Required for a marriage, an enrolment or an administrative application.",
    urlLabel: OFFICIAL,
    organisme: "Town hall where you live",
    pieces: ["Sworn statement form (provided by the town hall)"],
    where: "Town hall where you live",
  },
  "carte-electeur": {
    title: "Registering to vote",
    summary: "From age 18, or after moving, register during the electoral roll review periods opened by the electoral commission.",
    urlLabel: "Electoral commission (CEI) website",
    organisme: "Independent Electoral Commission (CEI)",
    pieces: ["Valid ID card or passport"],
    where: "The registration centres opened by the electoral commission during the electoral roll review",
    links: [OFFICIAL, "Check your registration (2025 roll)"],
    note: "The CEI was dissolved on 6 May 2026: the next review of the roll will be organised by the new elections body once it is in place.",
  },
  cmu: {
    title: "Universal health coverage (CMU)",
    summary: "The basic health insurance, compulsory for everyone who lives in Côte d'Ivoire. Enrolment is free.",
    urlLabel: "CNAM website",
    organisme: "National Health Insurance Fund (CNAM)",
    cost: "Free enrolment; contribution of 1,000 CFA francs per month per person",
    delay: "Card issued within one month",
    where: "CMU enrolment centres",
    links: ["CMU Mobile app", OFFICIAL],
    note: "Toll-free number: 800 00 900.",
  },
  cnps: {
    title: "CNPS: pensions, benefits and declarations",
    summary: "Employers: declare employees, pay contributions, request registration certificates. Insured people: follow your file and estimate your pension.",
    urlLabel: "e-CNPS portal",
    organisme: "National Social Security Fund (CNPS)",
    links: ["MA CNPS app", "CNPS website"],
  },
  "permis-carte-grise": {
    title: "Driving licence and vehicle registration",
    summary: "Appointments, duplicate licences, vehicle registration, transport cards and file tracking are handled with CGI Digital, the Ministry of Transport's platform.",
    urlLabel: "CGI Digital app",
    organisme: "Ministry of Transport, Integrated Management Centres (CGI)",
    note: "Call centre: 1302. A new licence applicant books an appointment on the platform.",
    links: ["Licence documents and fees (Ministry PDF)"],
  },
  vignette: {
    title: "Paying your vehicle tax (vignette)",
    summary: "The vignette is the yearly tax on motor vehicles (cars, motorbikes, lorries), collected by the General Tax Directorate. The amount depends on the vehicle's power and age.",
    urlLabel: "General Tax Directorate website",
    organisme: "General Tax Directorate (DGI)",
    pieces: ["The vehicle's registration document (carte grise)"],
    cost: "Depends on the vehicle's power and age: 13,500 to 250,000 CFA francs a year (more than two wheels), 3,500 to 12,000 CFA francs (two-wheelers). The tax office gives you the exact amount.",
    where: "The tax office you depend on (service des impôts de rattachement)",
    steps: [
      "Go to the tax office you depend on with the registration document.",
      "Ask for your vehicle's amount, then pay.",
      "Keep the vignette and the proof of payment with the vehicle's papers: they are checked on the road and needed to transfer the registration to a new owner.",
    ],
    links: ["Official rates (Taxes in Côte d'Ivoire, DGI PDF)", "Certificate of non-liability for the vignette", "Transferring a vehicle to a new owner"],
    note: "Some vehicles do not pay the vignette (diplomatic vehicles, unused vehicles, vehicles held by a dealer for sale, article 961 of the General Tax Code): ask the tax office for the certificate of non-liability (copy of the registration document and proof of your status, stated delay 2 days, valid 1 year). DGI free line: 800 88. Public transport vehicles (taxis, ride-hailing, motorbike taxis) also pay the transport licence tax (patente transport).",
  },
  "creer-entreprise": {
    title: "Starting a business",
    summary: "CEPICI's one-stop shop brings together the formalities for creating a company (trade register, tax registration, CNPS).",
    urlLabel: "Online one-stop shop (GUIF)",
    organisme: "Investment Promotion Centre of Côte d'Ivoire (CEPICI)",
    links: ["Information on creating a business"],
  },
  impots: {
    title: "Filing and paying taxes (businesses)",
    summary: "Online filing, online payment and payment certificates for registered businesses.",
    urlLabel: "e-impôts portal",
    organisme: "General Tax Directorate (DGI)",
    links: ["Registration guide (PDF)"],
  },
};

export const THEME_BLURB_EN: Record<string, string> = {
  identite: "ID card, passport, residence card",
  justice: "Certificate of nationality, criminal record",
  "etat-civil": "Birth, marriage, death, legalisation",
  transport: "Driving licence, vehicle registration",
  social: "CMU, CNPS",
  entreprise: "Start a business, file taxes",
  elections: "Electoral roll, voter card",
};

export const PORTALS_EN: Record<string, string> = {
  "servicepublic.gouv.ci": "The Administration's portal: every procedure, by theme",
  "e-justice.ci": "Certificate of nationality, criminal record, authentication",
  "oneci.ci": "Identity, civil status, residence card",
  "documents.ci": "Civil status records, legalisation and certification through La Poste",
};

/** The entry in the reader's language: English text over the French facts (URLs, mode, theme, source stay). */
export function demarcheIn(d: Demarche, lang: string): Demarche {
  if (lang !== "en") return d;
  const e = DEMARCHES_EN[d.id];
  if (!e) return d;
  return {
    ...d,
    title: e.title,
    summary: e.summary,
    urlLabel: e.urlLabel,
    organisme: e.organisme,
    pieces: e.pieces ?? d.pieces,
    cost: e.cost ?? d.cost,
    delay: e.delay ?? d.delay,
    where: e.where ?? d.where,
    steps: e.steps ?? d.steps,
    note: e.note ?? d.note,
    links: d.links?.map((l, i) => ({ ...l, l: e.links?.[i] ?? l.l })),
  };
}
