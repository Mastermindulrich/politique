import type { PriceNotice } from "@/lib/everyday";
import { clipDescription } from "@/lib/meta-text";

export const PRICES_PATH = "/ma-commune/prix";

type Meta = { title: string; description: string };

/** "905 FCFA" with the reader's thousands separator (a plain space in French, for snippets). */
function amount(n: number, fr: boolean) {
  return `${n.toLocaleString(fr ? "fr-FR" : "en-US", { maximumFractionDigits: 0 }).replace(/[\u202f\u00a0]/g, " ")} FCFA`;
}

/** "décembre 2026" / "December 2026" for a notice that starts on the 1st, else null. */
export function noticeMonth(validFrom: string, fr: boolean) {
  if (!/^\d{4}-\d{2}-01$/.test(validFrom)) return null;
  return new Date(`${validFrom}T12:00:00Z`).toLocaleDateString(fr ? "fr-FR" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** True once a notice's period is over and the next one is not entered yet: its prices are the last known, not today's. */
export const noticeOver = (p: { valid_to: string | null }, today = new Date().toISOString().slice(0, 10)) => Boolean(p.valid_to && p.valid_to < today);

/**
 * Search title and snippet of the official prices page. People search the month's prices
 * ("prix carburant décembre 2026"); price trackers answer with the numbers in the snippet,
 * so the page says the month and this month's litre and gas-bottle prices, not a generic line.
 */
export function priceMeta(prices: Pick<PriceNotice, "product" | "price_fcfa" | "valid_from">[], fr: boolean): Meta {
  const by = new Map(prices.map((p) => [p.product, p]));
  const fuel = by.get("super") ?? prices[0];
  const month = fuel ? noticeMonth(fuel.valid_from, fr) : null;
  if (!fuel) {
    return fr
      ? { title: "Prix officiels du carburant et du gaz", description: "Prix maximum à la pompe et des bouteilles de gaz en Côte d'Ivoire, fixés chaque mois par le gouvernement et valables dans tout le pays." }
      : { title: "Official fuel and gas prices", description: "Maximum pump and gas-bottle prices in Côte d'Ivoire, set every month by the government and valid nationwide." };
  }
  const litre = (["super", "gasoil", "petrole"] as const)
    .map((k) => by.get(k) && `${fr ? { super: "super", gasoil: "gasoil", petrole: "pétrole" }[k] : { super: "petrol", gasoil: "diesel", petrole: "kerosene" }[k]} ${amount(Number(by.get(k)!.price_fcfa), fr)}`)
    .filter(Boolean);
  const gas = by.get("butane_12");
  const parts: string[] = [];
  if (litre.length) parts.push(`${litre.join(", ")} ${fr ? "le litre" : "a litre"}`);
  if (gas) parts.push(`${fr ? "gaz butane 12,5 kg" : "12.5 kg butane"} ${amount(Number(gas.price_fcfa), fr)}`);
  const when = month ?? "";
  const title = fr ? `Prix du carburant et du gaz${when ? `, ${when}` : ""}` : `Fuel and gas prices${when ? `, ${when}` : ""}`;
  const lead = fr ? `Prix officiels${when ? ` de ${when}` : ""} en Côte d'Ivoire : ` : `Official prices${when ? ` for ${when}` : ""} in Côte d'Ivoire: `;
  const tail = fr ? ". Fixés par l'État, partout dans le pays." : ". Set by the government, nationwide.";
  const base = lead + parts.join(fr ? " ; " : "; ");
  // The prices come first; the closing sentence only if it fits whole in the snippet.
  const full = base + tail;
  return { title, description: full.length <= 158 ? full : clipDescription(base + ".") };
}
