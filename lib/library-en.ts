// The library's catalogue in English: titles, summaries and edition notes. The texts
// themselves stay in French, the only language they are published in.
import type { Lang } from "@/lib/content";
import type { LibraryEntry } from "@/lib/library";

type En = { reference: string; title: string; short: string; summary: string; version?: string; officialLabel?: string };

const EN: Record<string, En> = {
  constitution: {
    reference: "Law no. 2016-886 of 8 November 2016, amended by constitutional laws no. 2020-348 of 19 March 2020 and no. 2023-693 of 25 July 2023",
    title: "Constitution of the Republic of Côte d'Ivoire",
    short: "Constitution",
    summary: "The fundamental law: rights and duties, the President and Vice-President of the Republic, the Government, Parliament, the courts, the Constitutional Council, local authorities and amendment.",
    version: "Text in force on 15 November 2026",
    officialLabel: "Constitutional Council",
  },
  "code-electoral": {
    reference: "Ordinance no. 2020-356 of 8 April 2020 revising the Electoral Code, as amended",
    title: "Electoral Code",
    short: "Electoral Code",
    summary: "Who can vote and stand for election, voter rolls, campaigns, voting, counting and disputes, for every election.",
    version: "2020 text, updated with ordinance no. 2025-290 of 7 May 2025 (article 51)",
    officialLabel: "Independent Electoral Commission",
  },
  "reglement-assemblee-nationale": {
    reference: "Resolution no. 005 A of 27 July 2018 adopting the Rules of Procedure of the National Assembly",
    title: "Rules of Procedure of the National Assembly",
    short: "Assembly rules",
    summary: "How the Assembly is organised and works: bureau, groups, committees, sittings, the law-making process and scrutiny of the Government.",
    version: "Text published by the National Assembly",
    officialLabel: "National Assembly",
  },
  "loi-cei": {
    reference: "Law no. 2001-634 of 9 October 2001 on the composition, organisation, powers and functioning of the CEI, as amended",
    title: "Law on the Independent Electoral Commission",
    short: "Electoral Commission law",
    summary: "Historical text: the CEI was dissolved on 6 May 2026. What the CEI was, its tasks, who sat on it nationally and locally, and how it worked and was funded.",
    version: "CEI compilation as of 2020, without amending law no. 2022-886 of 23 November 2022",
  },
  "code-penal": {
    reference: "Law no. 2019-574 of 26 June 2019 on the Criminal Code, as amended",
    title: "Criminal Code",
    short: "Criminal Code",
    summary: "Offences and their penalties: general rules of criminal liability, then each crime, offence and petty offence against the State, persons and property.",
    version: "Consolidated text, updated with laws no. 2021-893 of 21 December 2021 and no. 2024-358 of June 2024 (typed by loidici.biz)",
    officialLabel: "National Assembly (2019 text)",
  },
  "code-procedure-penale": {
    reference: "Law no. 2018-975 of 27 December 2018 on the Code of Criminal Procedure, as amended",
    title: "Code of Criminal Procedure",
    short: "Criminal Procedure Code",
    summary: "How criminal justice investigates, prosecutes and judges: judicial police, police custody, investigation, courts, appeals, enforcement of sentences and the rights of the accused.",
    version: "Consolidated text, updated with laws no. 2022-192 of 11 March 2022, no. 2023-894 of 2023 and no. 2024-359 of 11 June 2024 (typed by loidici.biz)",
  },
  "loi-conseil-constitutionnel": {
    reference: "Organic law no. 2022-222 of 25 March 2022 on the organisation and functioning of the Constitutional Council",
    title: "Organic Law on the Constitutional Council",
    short: "Constitutional Council law",
    summary: "Who sits on the Constitutional Council, the status of its members, and its procedures: review of laws, election disputes, referendums, swearing-in and declaring a vacancy.",
    version: "2022 text (typed by loidici.biz)",
  },
  "loi-cour-des-comptes": {
    reference: "Organic law no. 2018-979 of 27 December 2018 on the powers, composition, organisation and functioning of the Court of Auditors",
    title: "Organic Law on the Court of Auditors",
    short: "Court of Auditors law",
    summary: "The court that checks public money: its powers, its judges, the auditing of public accounts, management faults and the help it owes the Government and Parliament.",
    version: "2018 text (typed by loidici.biz)",
  },
  "loi-successions": {
    reference: "Law no. 2019-573 of 26 June 2019 on inheritance",
    title: "Law on Inheritance",
    short: "Inheritance law",
    summary: "Who inherits and how: opening of the estate, order of heirs (children, parents, brothers and sisters, surviving spouse), acceptance or refusal, sharing and payment of debts.",
    version: "2019 text (typed by loidici.biz)",
  },
  "loi-minorite": {
    reference: "Law no. 2019-572 of 26 June 2019 on minors",
    title: "Law on Minors",
    short: "Minors law",
    summary: "The rights of a minor child and who exercises them: joint parental authority, management of the child's property, guardianship, emancipation and the role of the guardianship judge.",
    version: "2019 text (typed by loidici.biz)",
  },
  "loi-mariage": {
    reference: "Law no. 2019-570 of 26 June 2019 on marriage",
    title: "Law on Marriage",
    short: "Marriage law",
    summary: "Conditions for marrying, objections, ceremony and proof of marriage, rights and duties of spouses, property regimes, annulment and dissolution.",
    version: "2019 text (typed by loidici.biz)",
  },
  "code-travail": {
    reference: "Law no. 2015-532 of 20 July 2015 on the Labour Code, as amended",
    title: "Labour Code",
    short: "Labour Code",
    summary: "The rules for salaried work in the private sector: hiring and contracts, working hours and leave, pay, health and safety, unions, staff representatives, collective agreements, disputes and penalties.",
    version: "2015 text, updated with ordinance no. 2021-902 of 22 December 2021 (typed by loidici.biz)",
  },
  "loi-collectivites": {
    reference: "Law no. 2012-1128 of 13 December 2012 on the organisation of local authorities",
    title: "Law on the Organisation of Local Authorities",
    short: "Local authorities",
    summary: "How regions and communes work: councils, mayors and regional presidents, powers, budget, property, staff, cooperation between local authorities and State supervision.",
    officialLabel: "Official Journal (published by the CEI)",
  },
};

/** A library entry with its catalogue text in the reader's language. */
export function libraryIn<E extends LibraryEntry>(e: E, lang: Lang): E {
  if (lang !== "en") return e;
  const en = EN[e.id];
  if (!en) return e;
  return {
    ...e,
    reference: en.reference,
    title: en.title,
    short: en.short,
    summary: en.summary,
    officialLabel: en.officialLabel ?? e.officialLabel,
    edition: e.edition ? { version: en.version ?? e.edition.version } : e.edition,
  };
}

export const UPCOMING_EN = ["Rules of Procedure of the Senate", "Laws on names, civil status and filiation"];

export const EDITION_NOTICE_EN =
  "POLITIQUE edition prepared from the official text, for information. Official texts are not protected by copyright (law no. 2016-555 of 26 July 2016, art. 10). Only the version published in the Official Journal of the Republic of Côte d'Ivoire is authoritative.";
