import Link from "next/link";
import { communeCoords } from "@/lib/commune-coords";
import { WEATHER_SOURCE, symbolIcon, symbolLabel } from "@/lib/weather";
import { fetchWeather } from "@/lib/weather-server";

type Lang = "fr" | "en";

/**
 * Today's weather and the next days for a commune, from Apple WeatherKit or MET Norway's open forecast. Rendered
 * inside a Suspense boundary: a slow forecast never holds the page. Shows nothing when the
 * commune has no position or the forecast cannot be read.
 */
export async function WeatherCard({ communeId, lang }: { communeId: number; lang: Lang }) {
  const c = communeCoords(communeId);
  const w = c ? await fetchWeather(c.lat, c.lon) : null;
  if (!w) return null;
  const fr = lang === "fr";
  const src = w.source ?? WEATHER_SOURCE;
  const now = symbolLabel(w.now.symbol);
  const day = (iso: string, i: number) =>
    i === 0 ? (fr ? "Auj." : "Today") : new Date(iso + "T12:00:00Z").toLocaleDateString(fr ? "fr-FR" : "en-GB", { weekday: "short" }).replace(".", "");
  const warn = w.warning;
  const warnText = !warn
    ? null
    : warn.kind === "pluie"
      ? fr
        ? `${warn.level === "forte" ? "Très fortes pluies" : "Fortes pluies"} prévues : ${w.rain24.toLocaleString("fr-FR")} mm en 24 h. Évitez les zones inondables et les caniveaux.`
        : `${warn.level === "forte" ? "Very heavy rain" : "Heavy rain"} forecast: ${w.rain24} mm in 24 hours. Keep away from flood-prone spots and drains.`
      : warn.kind === "orage"
        ? fr ? "Orages prévus dans les 24 heures. Abritez-vous et débranchez les appareils." : "Thunderstorms forecast within 24 hours. Take shelter and unplug appliances."
        : fr ? `Forte chaleur prévue (jusqu'à ${w.today.max} °C). Buvez souvent, évitez le soleil aux heures chaudes.` : `Strong heat forecast (up to ${w.today.max} °C). Drink often, avoid the midday sun.`;

  return (
    <div className="mt-3 rounded-2xl border border-line px-3.5 py-3">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="text-[34px] leading-none">{symbolIcon(w.now.symbol)}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <b className="font-display text-[24px] tabular-nums leading-none">{w.now.temp}°</b>
            <span className="truncate text-[14px] font-semibold">{now[lang]}</span>
          </span>
          <span className="mt-0.5 block text-[12.5px] text-muted tabular-nums">
            {fr ? "Min" : "Low"} {w.today.min}° · {fr ? "max" : "high"} {w.today.max}° · {fr ? "pluie 24 h" : "rain 24 h"} {w.rain24.toLocaleString(fr ? "fr-FR" : "en-US")} mm
          </span>
        </span>
      </div>
      {warnText && (
        <p role="status" className="mt-2.5 rounded-xl bg-orange-soft px-3 py-2 text-[13px] leading-snug text-ink">
          <b>{fr ? "Prévision : " : "Forecast: "}</b>
          {warnText}{" "}
          <Link href="/ma-commune/numeros" className="font-semibold text-green-deep hover:underline">{fr ? "Numéros d'urgence" : "Emergency numbers"}</Link>
        </p>
      )}
      <ol className="mt-3 grid grid-cols-6 gap-1 text-center" aria-label={fr ? "Les prochains jours" : "The next days"}>
        {w.days.map((d, i) => (
          <li key={d.date} className="min-w-0" title={`${symbolLabel(d.symbol)[lang]} · ${d.rain} mm`}>
            <span className="block text-[11px] font-semibold capitalize text-muted">{day(d.date, i)}</span>
            <span aria-hidden="true" className="block text-[18px] leading-6">{symbolIcon(d.symbol)}</span>
            <span className="block text-[12px] font-semibold tabular-nums">{d.max}°</span>
            <span className="block text-[11px] text-muted tabular-nums">{d.min}°</span>
            <span className="sr-only">{symbolLabel(d.symbol)[lang]}, {d.rain} mm</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] text-muted">
        {fr ? "Prévisions " : "Forecast by "}
        <a href={src.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{src.label}</a>{src.licence ? ` (${src.licence})` : ""}
        {fr ? ", mises à jour toutes les 30 min. Les alertes officielles restent celles de la SODEXAM et de l'ONPC." : ", refreshed every 30 min. Official warnings remain those of SODEXAM and ONPC."}
      </p>
    </div>
  );
}

/** Same footprint while the forecast loads, so the tiles below do not jump. */
export function WeatherSkeleton() {
  return <div aria-hidden="true" className="mt-3 h-[150px] animate-pulse rounded-2xl border border-line bg-paper/60" />;
}
