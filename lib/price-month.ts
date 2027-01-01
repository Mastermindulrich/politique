import type { PriceNotice } from "@/lib/everyday";

/** The ministry publishes one list a month; the press reports it. Written once, for the form and the page. */
const MINISTRY = "Prix maxima du ministère des Mines, du Pétrole et de l'Énergie (Direction générale des hydrocarbures)";
const MONTHS: Record<string, string> = { janvier: "January", "février": "February", mars: "March", avril: "April", mai: "May", juin: "June", juillet: "July", "août": "August", septembre: "September", octobre: "October", novembre: "November", "décembre": "December" };

/** First and last day of a "2027-01" month. */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

/** The month whose prices come next: this month while it is missing, else the one after. */
export function monthToEnter(prices: Pick<PriceNotice, "valid_from">[], today = new Date().toISOString().slice(0, 10)) {
  const last = prices.map((p) => p.valid_from.slice(0, 7)).sort().at(-1) ?? "";
  const now = today.slice(0, 7);
  if (last < now) return now;
  const [y, m] = last.split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
}

/** "Prix maxima du ministère ..., rapportés par Koaci, janvier 2027" */
export function monthSource(media: string, month: string) {
  const when = new Date(`${month}-01T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
  return `${MINISTRY}, rapportés par ${media.trim()}, ${when}`;
}

/** The source line of a notice in the reader's language (they are stored in French). */
export function priceSource(label: string, lang: "fr" | "en") {
  if (lang !== "en" || !label) return label;
  return label
    .replace(/^Arrêtés? (?:interministériels? )?du ministère des Mines, du Pétrole et de l'Énergie/, "Order of the Ministry of Mines, Petroleum and Energy")
    .replace(/^Prix maxima du ministère des Mines, du Pétrole et de l'Énergie/, "Maximum prices set by the Ministry of Mines, Petroleum and Energy")
    .replace("(Direction générale des hydrocarbures)", "(Directorate General of Hydrocarbons)")
    .replace("rapportés par", "reported by")
    .replace("note du", "note of")
    .replace(/(?:(\d{1,2})(?:er)? )?(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre) (\d{4})/g, (_, d, m, y) => `${d ? `${d} ` : ""}${MONTHS[m]} ${y}`);
}

/** The list for a month comes out in the last days of the one before: no form for it earlier, so no month is entered by guess. */
export const monthIsDue = (month: string, today = new Date().toISOString().slice(0, 10)) => Date.parse(`${month}-01`) - Date.parse(today) <= 5 * 86_400_000;
