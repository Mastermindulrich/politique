import type { Metadata } from "next";
import { cache } from "react";
import { SourceNote, fcfa } from "@/app/components/everyday";

const MONTHS: Record<string, string> = { janvier: "January", "février": "February", mars: "March", avril: "April", mai: "May", juin: "June", juillet: "July", "août": "August", septembre: "September", octobre: "October", novembre: "November", "décembre": "December" };

/** "Arrêté du ministère des Mines, du Pétrole et de l'Énergie, 30 novembre 2026", for English readers. */
function priceSource(label: string, lang: "fr" | "en") {
  if (lang !== "en" || !label) return label;
  return label
    .replace(/^Arrêtés? (?:interministériels? )?du ministère des Mines, du Pétrole et de l'Énergie/, "Order of the Ministry of Mines, Petroleum and Energy")
    .replace(/(\d{1,2})(?:er)? (janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre) (\d{4})/g, (_, d, m, y) => `${d} ${MONTHS[m]} ${y}`);
}
import { PriceTrend, priceSteps } from "@/app/components/price-trend";
import { PriceForm } from "@/app/components/everyday-forms";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { currentPrices, priceHistory } from "@/lib/data/everyday";
import { formatDate } from "@/lib/i18n";
import { priceMeta, PRICES_PATH } from "@/lib/price-meta";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";

// The browser tab says the page's name in the reader's language.
// Search engines and link previews get the month and its prices (lib/price-meta.ts).
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  const m = priceMeta(await pricesNow(), fr);
  return {
    title: m.title,
    description: m.description,
    alternates: { canonical: PRICES_PATH },
    openGraph: { title: m.title, description: m.description, url: PRICES_PATH },
  };
}

// The tab title and the page read the month's notice once per request.
const pricesNow = cache(async () => currentPrices(await createClient()));

// The notices are published in French; English readers get the usual names for the regulated products.
const EN_PRODUCT: Record<string, string> = { super: "Unleaded petrol (super)", gasoil: "Diesel", petrole: "Kerosene", butane_6: "Butane gas, 6 kg", butane_12: "Butane gas, 12.5 kg", butane_15: "Butane gas, 15 kg", butane_17: "Butane gas, 17.5 kg", butane_25: "Butane gas, 25 kg", butane_28: "Butane gas, 28 kg" };
const EN_UNIT: Record<string, string> = { litre: "litre", bouteille: "bottle", kg: "kg" };

/** The official fuel and gas prices of the month, with the change from the previous notice. */
export default async function PricesPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const supabase = await createClient();
  const [prices, history] = await Promise.all([pricesNow(), priceHistory(supabase)]);
  const mod = Boolean(viewer && (viewer.is_moderator || viewer.is_admin || viewer.is_owner));
  const before = (product: string, from: string) => [...history].reverse().find((h) => h.product === product && h.valid_from < from);
  // The notice is monthly. Once its month is over and the next one is not entered yet, say so
  // instead of passing last month's prices off as this month's.
  const today = new Date().toISOString().slice(0, 10);
  const late = prices.find((p) => p.valid_to && p.valid_to < today);
  // A notice for exactly one calendar month reads as the month ("décembre 2026").
  const wholeMonth = (p: { valid_from: string; valid_to: string | null }) => {
    if (!p.valid_to || !p.valid_from.endsWith("-01") || p.valid_to.slice(0, 7) !== p.valid_from.slice(0, 7)) return false;
    const d = new Date(p.valid_to + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + 1);
    return d.getUTCDate() === 1;
  };
  const monthName = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString(fr ? "fr-FR" : "en-GB", { month: "long", year: "numeric" });

  return (
    <>
      <PageHeader title={fr ? "Prix officiels" : "Official prices"} back="/ma-commune" />
      <p className="border-b border-line px-4 py-3.5 text-[14px] leading-relaxed text-muted">
        {fr ? "Prix maximum à la pompe et des bouteilles de gaz fixés chaque mois par le gouvernement, valables dans tout le pays." : "Maximum pump and gas-bottle prices set every month by the government, valid nationwide."}
      </p>
      {late && (
        <p className="border-b border-line bg-orange-soft px-4 py-3 text-[13px] leading-relaxed text-ink">
          {fr
            ? `Les prix de ${monthName(today)} ne sont pas encore publiés ici. Ci-dessous, ceux de ${monthName(late.valid_from)} : ils restent souvent inchangés, mais vérifiez l'affichage à la station.`
            : `${monthName(today)}'s prices are not published here yet. Below are ${monthName(late.valid_from)}'s: they often stay the same, but check the board at the station.`}
        </p>
      )}
      {prices.length === 0 ? (
        <Empty>{fr ? "Aucun prix publié." : "No price published."}</Empty>
      ) : (
        <ul className="divide-y divide-line border-b border-line">
          {prices.map((p) => {
            const prev = before(p.product, p.valid_from);
            const diff = prev ? p.price_fcfa - prev.price_fcfa : 0;
            return (
              <li key={p.id} className="px-4 py-3.5">
                <div className="flex items-center gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold">{fr ? p.label : EN_PRODUCT[p.product] ?? p.label}</span>
                  <span className="block text-[13px] text-muted">{fr ? p.unit : EN_UNIT[p.unit] ?? p.unit} · {wholeMonth(p) ? monthName(p.valid_from) : p.valid_to ? (fr ? `du ${formatDate(p.valid_from, lang)} au ${formatDate(p.valid_to, lang)}` : `${formatDate(p.valid_from, lang)} to ${formatDate(p.valid_to, lang)}`) : `${fr ? "depuis le" : "since"} ${formatDate(p.valid_from, lang)}`}</span>
                </span>
                <span className="text-right">
                  <span className="block font-display text-[19px] font-bold tabular-nums">{fcfa(p.price_fcfa, lang)}</span>
                  {prev && (
                    <span className={`block text-[12px] font-semibold tabular-nums ${diff > 0 ? "text-red-600 dark:text-red-400" : diff < 0 ? "text-green-deep" : "text-muted"}`}>
                      {diff === 0 ? (fr ? "inchangé" : "unchanged") : `${diff > 0 ? "+" : "−"}${fcfa(Math.abs(diff), lang)}`}
                    </span>
                  )}
                </span>
                </div>
                {/* A year of this price, once there is more than one month to show. */}
                {(() => {
                  const steps = priceSteps(history, p.product);
                  if (steps.length > 1) return <PriceTrend steps={steps} lang={lang} unit={fr ? p.unit : EN_UNIT[p.unit] ?? p.unit} />;
                  // One price all year: a flat line says less than a sentence.
                  if (steps[0] && steps[0].from !== steps[0].to) {
                    const since = new Date(`${steps[0].from}-01T12:00:00Z`).toLocaleDateString(fr ? "fr-FR" : "en-GB", { month: "long", year: "numeric" });
                    return <p className="mt-1 text-[12.5px] text-muted">{fr ? `Même prix depuis ${since} au moins.` : `Same price since at least ${since}.`}</p>;
                  }
                  return null;
                })()}
              </li>
            );
          })}
        </ul>
      )}
      {prices[0] && (
        <SourceNote>
          {fr ? "Source : " : "Source: "}
          {prices[0].source_url ? <a href={prices[0].source_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-green-deep hover:underline">{priceSource(prices[0].source_label, lang)}</a> : priceSource(prices[0].source_label, lang)}
        </SourceNote>
      )}
      {mod && <div className="border-t border-line px-4 py-4"><PriceForm lang={lang} /></div>}
    </>
  );
}
