import type { Metadata } from "next";
import { SourceNote, fcfa } from "@/app/components/everyday";
import { PriceForm } from "@/app/components/everyday-forms";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { currentPrices, priceHistory } from "@/lib/data/everyday";
import { formatDate } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Prix officiels" : "Official prices" };
}

// The notices are published in French; English readers get the usual names for the regulated products.
const EN_PRODUCT: Record<string, string> = { super: "Unleaded petrol (super)", gasoil: "Diesel", petrole: "Kerosene", butane_6: "Butane gas, 6 kg", butane_12: "Butane gas, 12.5 kg" };
const EN_UNIT: Record<string, string> = { litre: "litre", bouteille: "bottle", kg: "kg" };

/** The official fuel and gas prices of the month, with the change from the previous notice. */
export default async function PricesPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const supabase = await createClient();
  const [prices, history] = await Promise.all([currentPrices(supabase), priceHistory(supabase)]);
  const mod = Boolean(viewer && (viewer.is_moderator || viewer.is_admin || viewer.is_owner));
  const before = (product: string, from: string) => [...history].reverse().find((h) => h.product === product && h.valid_from < from);

  return (
    <>
      <PageHeader title={fr ? "Prix officiels" : "Official prices"} back="/ma-commune" />
      <p className="border-b border-line px-4 py-3.5 text-[14px] leading-relaxed text-muted">
        {fr ? "Prix maximum à la pompe et des bouteilles de gaz fixés chaque mois par le gouvernement, valables dans tout le pays." : "Maximum pump and gas-bottle prices set every month by the government, valid nationwide."}
      </p>
      {prices.length === 0 ? (
        <Empty>{fr ? "Aucun prix publié." : "No price published."}</Empty>
      ) : (
        <ul className="divide-y divide-line border-b border-line">
          {prices.map((p) => {
            const prev = before(p.product, p.valid_from);
            const diff = prev ? p.price_fcfa - prev.price_fcfa : 0;
            return (
              <li key={p.id} className="flex items-center gap-3 px-4 py-3.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold">{fr ? p.label : EN_PRODUCT[p.product] ?? p.label}</span>
                  <span className="block text-[13px] text-muted">{fr ? p.unit : EN_UNIT[p.unit] ?? p.unit} · {fr ? "depuis le" : "since"} {formatDate(p.valid_from, lang)}</span>
                </span>
                <span className="text-right">
                  <span className="block font-display text-[19px] font-bold tabular-nums">{fcfa(p.price_fcfa, lang)}</span>
                  {prev && (
                    <span className={`block text-[12px] font-semibold tabular-nums ${diff > 0 ? "text-red-600 dark:text-red-400" : diff < 0 ? "text-green-deep" : "text-muted"}`}>
                      {diff === 0 ? (fr ? "inchangé" : "unchanged") : `${diff > 0 ? "+" : "−"}${fcfa(Math.abs(diff), lang)}`}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {prices[0] && (
        <SourceNote>
          {fr ? "Source : " : "Source: "}
          {prices[0].source_url ? <a href={prices[0].source_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-green-deep hover:underline">{prices[0].source_label}</a> : prices[0].source_label}
        </SourceNote>
      )}
      {mod && <div className="border-t border-line px-4 py-4"><PriceForm lang={lang} /></div>}
    </>
  );
}
