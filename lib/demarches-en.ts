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
      "Through marriage, depending on the date: certificate of non-divorce (married since 3 January 2004) or certificate that nationality was not declined (attestation de non-déclination, married between 27 January 1973 and 1 January 2004)",
      "Through naturalisation: the naturalisation decree (or the page of the Official Journal), the full transcribed copy of the birth certificate and the certificate that nationality was not withdrawn (attestation de non-déchéance)",
      "Through declaration: the acquisition letter, the first certificate signed by the minister and the full copy of the birth certificate",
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
      "Foreigner born outside Côte d'Ivoire: birth certificate extract certified by your consulate in Côte d'Ivoire",
      "Became Ivorian and born abroad: transcribed birth certificate and proof of the nationality acquired",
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
    pieces: ["The document to authenticate", "The applicant's ID document"],
    cost: "3,000 CFA francs for a certificate or criminal record extract, 5,000 CFA francs for a court decision, + 500 CFA francs service fee",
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
      "Born abroad: the birth certificate issued by the embassy of Côte d'Ivoire or the Ministry of Foreign Affairs",
      "Regulated profession: proof of the profession",
      "In every case: the payment receipt for the stamp",
    ],
    cost: "Enrolment stamp: 5,000 CFA francs",
    steps: [
      "Buy the stamp online (bank card or mobile money).",
      "If you wish, fill in your form beforehand on ONECI's pre-enrolment site.",
      "Go to an ONECI centre with the receipt and the documents.",
      "Track the production of the card online, then collect it with the collection message (ID/BL number).",
    ],
    links: ["Pre-enrol online", "Check the status of my ID card", "Find my NNI number", "Official list of documents (PDF)", "Diaspora: appointments and pre-enrolment", "Report a found ID card"],
    note: "Any question? ONECI answers on 1340 or 27 22 50 99 20.",
  },
  passeport: {
    title: "Biometric passport",
    summary: "Pre-enrolment, appointment and payment online, then fingerprints and photo at the office. Valid for five years.",
    urlLabel: "Pre-enrol on monpasseport.ci",
    organisme: "Ministry of the Interior, with SNEDAI",
    pieces: [
      "A recent passport photo",
      "Valid national ID card (original and copy), except for a child under 14",
      "Original birth certificate extract",
      "The receipt, appointment confirmation and form received by e-mail after pre-enrolment",
      "Trader: trade register; driver: employment certificate; wife using her husband's name: marriage certificate",
      "Minor: parental authorisation legalised at the town hall and a copy of the parent's ID card",
      "Renewal: the old passport (original and copy). If it is still valid, an adult who is Ivorian by origin only brings the old passport and the photo",
    ],
    cost: "40,000 CFA francs",
    delay: "72 hours after approval by the air and border police",
    steps: [
      "Create an account, enter your details and choose an appointment.",
      "Pay online (card, Orange Money, MTN MoMo, Moov, Ecobank Pay) or in cash at BACI, Ecobank or NSIA.",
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
    note: "After that, the town hall can no longer register the birth directly: a court order (jugement supplétif) is needed (see \"Late birth registration\").",
  },
  "jugement-suppletif": {
    title: "Late birth registration: birth never registered (jugement supplétif)",
    summary: "If your birth (or your child's) was not registered within 3 months, the court records it with a supplementary judgment (jugement supplétif); the town hall then enters it in the register and issues the certificate.",
    urlLabel: OFFICIAL,
    organisme: "Court of first instance (or court section), then the town hall or sub-prefecture of the place of birth",
    pieces: [
      "A request addressed to the President of the court (form available at the court registry)",
      "The medical birth certificate (doctor or midwife) or, failing that, a medical certificate of physiological age issued by the town hall or sub-prefecture of the place of birth",
      "A certificate of non-registration of birth (town hall or sub-prefecture of the place of birth)",
      "Photocopies of the father's and mother's ID documents (ID card or identity attestation)",
    ],
    cost: "35,000 CFA francs (adult) or 25,000 CFA francs (minor) according to the official page; ask the court registry for the current fee before paying",
    where: "Court registry (the registry tells you which court handles your case)",
    steps: [
      "Get the certificate of non-registration (and, without a birth certificate, the physiological age certificate) from the town hall or sub-prefecture of the place of birth",
      "File the request and documents at the court registry",
      "Attend the hearing with one or both biological parents and two adult witnesses",
      "Have the judgment transcribed in the town hall's civil register, which then issues the birth certificate extract",
    ],
    note: "A free special procedure (law no. 2018-863) existed for people never registered; extended until 4 April 2025 according to the Ministry of Justice (AIP, March 2024). Ask the court whether it is still open. Beware of announcements of paid \"mobile hearings\": the ministry has denied them.",
  },
  "declarer-deces": {
    title: "Registering a death",
    summary: "To be done at the town hall of the place of death within fifteen days; the death certificate is then needed for the estate and pensions.",
    urlLabel: OFFICIAL,
    organisme: "Town hall of the place of death",
    pieces: ["Official report establishing the death", "ID document of the deceased (or their birth certificate extract, passport or certificate of nationality)", "ID card of the person registering the death", "Marriage certificate of the deceased, if any"],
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
      "Military personnel: certificate of service and authorisation from the chain of command",
      "Foreign spouse: certificate of capacity to marry",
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
    summary: "From age 18, or after moving, register during the electoral roll review periods. None is open at the moment.",
    urlLabel: "Former electoral commission (CEI) website",
    organisme: "Administration in charge of elections, still to be set up (the CEI is dissolved)",
    pieces: ["Valid ID card or passport"],
    where: "The registration centres opened during the electoral roll review",
    links: [OFFICIAL, "Check your registration (2025 roll)"],
    note: "The CEI was dissolved on 6 May 2026. A draft Electoral Code, which hands the electoral roll to an administration in charge of elections, is due before Parliament in 2027. No review date has been announced.",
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
      "Keep the vignette and the proof of payment with the vehicle's papers: they are needed to transfer the registration to a new owner.",
    ],
    links: ["Official rates (Taxes in Côte d'Ivoire, DGI PDF)", "Certificate of non-liability for the vignette", "Transferring a vehicle to a new owner"],
    note: "Some vehicles do not pay the vignette (diplomatic vehicles, unused vehicles, vehicles held by a dealer for sale, article 961 of the General Tax Code): ask the tax office for the certificate of non-liability (copy of the registration document and proof of your status, stated delay 2 days, valid 1 year). DGI free line: 800 88.",
  },
  "creer-entreprise": {
    title: "Starting a business",
    summary: "CEPICI's one-stop shop brings together the formalities for creating a company (trade register, tax registration, CNPS).",
    urlLabel: "Online one-stop shop (GUIF)",
    organisme: "Investment Promotion Centre of Côte d'Ivoire (CEPICI)",
    links: ["Information on creating a business"],
    note: "CEPICI was reorganised on 16 December 2026: its one-stop shop and platforms stay open, and applications and documents already issued remain valid. Information: 9901.",
  },
  impots: {
    title: "Filing and paying taxes (businesses)",
    summary: "Online filing, online payment and payment certificates for registered businesses.",
    urlLabel: "e-impôts portal",
    organisme: "General Tax Directorate (DGI)",
    links: ["Registration guide (PDF)"],
  },
  "mutation-carte-grise": {
    title: "Putting a vehicle registration in your name (mutation)",
    summary: "Changing a vehicle's owner: after buying a used car or motorbike, the transfer (mutation, change of owner) writes the new owner's name on the registration document (carte grise). It is done at an Integrated Management Centre (CGI) of the Ministry of Transport.",
    urlLabel: "Official page on servicepublic.gouv.ci",
    organisme: "Ministry of Transport, Integrated Management Centres (CGI)",
    pieces: [
      "The registration document (clear photocopy, original shown), marked « cédé » (sold) with the date of sale, written clearly",
      "The buyer's valid ID document (clear photocopy; for a company: trade register and the legal representative's ID)",
      "The seller's ID document, as owner of the vehicle (clear photocopy)",
      "The certificate of transfer of ownership: the certified sale contract (original)",
      "The valid vignette (vehicle tax) and roadworthiness certificate (clear photocopies, originals shown)",
      "The vehicle's valid insurance certificate (clear photocopy)",
      "A CIE or SODECI bill of the buyer and of the seller, or a certificate of residence (photocopy)",
    ],
    cost: "10,000 to 30,000 CFA francs depending on the vehicle, plus 100 CFA francs for the stamp. Motorbike: 10,000 CFA francs; vehicle of 7 HP or less: 20,000 CFA francs; 8 to 15 HP: 25,000 CFA francs; more than 15 HP: 30,000 CFA francs; trailer and semi-trailer: 30,000 CFA francs.",
    delay: "1 day according to the official page",
    where: "An Integrated Management Centre (CGI), in the regional transport directorates",
    steps: [
      "The seller writes « cédé » and the date of sale on the registration document, then you both sign the sale contract and have it certified (town hall or sub-prefecture).",
      "Check that the vehicle's vignette, roadworthiness test and insurance are valid.",
      "Hand in the file at a CGI and pay the fee for the vehicle's power.",
      "Collect the new registration document in your name.",
    ],
    links: ["Registration documents and fees (Ministry of Transport PDF)"],
    note: "If the registration is not in the seller's name (owner deceased, company in liquidation), you also need the papers naming the seller (death certificate, family council minutes and certificate of inheritance, or the liquidator's appointment). A registration missing from the database needs the original registration extract. A stolen vehicle can be blocked by an « opposition à mutation » (15,000 CFA francs, lifted for the same amount). CGI call centre: 1302.",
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
