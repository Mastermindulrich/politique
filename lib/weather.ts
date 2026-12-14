// The weather of a commune, from the Norwegian Meteorological Institute's open forecast
// (MET Norway Locationforecast 2.0, data under CC BY 4.0, free for any use with credit; it
// runs ECMWF's global model outside the Nordic countries). Read on the server, kept 30
// minutes, as their terms ask (identify the app, cache, no more than 4 decimals).
// summarize() has no imports so the tests can run it on a saved answer.

export type MetTimestep = {
  time: string;
  data: {
    instant: { details: { air_temperature?: number; relative_humidity?: number; wind_speed?: number } };
    next_1_hours?: { summary: { symbol_code: string }; details: { precipitation_amount?: number } };
    next_6_hours?: { summary: { symbol_code: string }; details: { precipitation_amount?: number } };
    next_12_hours?: { summary: { symbol_code: string } };
  };
};
export type MetForecast = { properties: { meta: { updated_at: string }; timeseries: MetTimestep[] } };

export type Day = { date: string; min: number; max: number; rain: number; symbol: string };
export type Weather = {
  updated: string;
  now: { temp: number; symbol: string; humidity: number | null; wind: number | null };
  rain24: number;
  today: { min: number; max: number };
  days: Day[];
  /** Strongest warning for the next 24 hours, if any. */
  warning: null | { kind: "pluie" | "orage" | "chaleur"; level: "vigilance" | "forte" };
  /** Who made the forecast, credited under the card. */
  source?: WeatherSource;
};
export type WeatherSource = { label: string; url: string; licence: string | null };

const r1 = (n: number) => Math.round(n * 10) / 10;
const base = (s: string) => s.replace(/_(day|night|polartwilight)$/, "");

/**
 * Turns MET Norway's time series into what the card shows. Côte d'Ivoire is on UTC all year,
 * so a "day" is a UTC date.
 */
export function summarize(f: MetForecast, now = new Date()): Weather | null {
  const ts = f.properties?.timeseries ?? [];
  const nowMs = now.getTime();
  const upcoming = ts.filter((t) => Date.parse(t.time) > nowMs - 3600_000);
  const first = upcoming[0];
  if (!first || first.data.instant.details.air_temperature === undefined) return null;
  const in24 = upcoming.filter((t) => Date.parse(t.time) < nowMs + 24 * 3600_000);
  // Hourly steps carry next_1_hours; once the series turns 6-hourly, next_6_hours.
  let rain24 = 0, covered = 0;
  for (const t of in24) {
    if (covered >= 24) break;
    if (t.data.next_1_hours) { rain24 += t.data.next_1_hours.details.precipitation_amount ?? 0; covered += 1; }
    else if (t.data.next_6_hours) { rain24 += t.data.next_6_hours.details.precipitation_amount ?? 0; covered += 6; }
  }
  const byDay = new Map<string, MetTimestep[]>();
  for (const t of ts) {
    const d = t.time.slice(0, 10);
    byDay.set(d, [...(byDay.get(d) ?? []), t]);
  }
  const todayKey = now.toISOString().slice(0, 10);
  const days: Day[] = [];
  for (const [date, list] of byDay) {
    if (date < todayKey) continue;
    const temps = list.map((t) => t.data.instant.details.air_temperature).filter((x): x is number => typeof x === "number");
    if (temps.length < 3) continue;
    let rain = 0, hours = 0;
    for (const t of list) {
      if (hours >= 24) break;
      if (t.data.next_1_hours) { rain += t.data.next_1_hours.details.precipitation_amount ?? 0; hours += 1; }
      else if (t.data.next_6_hours) { rain += t.data.next_6_hours.details.precipitation_amount ?? 0; hours += 6; }
    }
    // The day's look: the 12-hour symbol from the morning step, else the wettest one.
    const morning = list.find((t) => t.time.slice(11, 13) === "06" && t.data.next_12_hours) ?? list.find((t) => t.data.next_12_hours);
    const symbol = morning?.data.next_12_hours?.summary.symbol_code ?? list.find((t) => t.data.next_6_hours)?.data.next_6_hours?.summary.symbol_code ?? "cloudy";
    days.push({ date, min: Math.round(Math.min(...temps)), max: Math.round(Math.max(...temps)), rain: r1(rain), symbol: base(symbol) });
  }
  const temps24 = in24.map((t) => t.data.instant.details.air_temperature).filter((x): x is number => typeof x === "number");
  const thunder = in24.some((t) => /thunder/.test(t.data.next_1_hours?.summary.symbol_code ?? t.data.next_6_hours?.summary.symbol_code ?? ""));
  const max24 = Math.max(...temps24);
  // Our own thresholds, not an official warning: 30 mm of rain in 24 hours is heavy rain and
  // 50 mm is the kind of day that floods low-lying streets; 37 °C is a heat worth flagging.
  // The card says these come from a forecast, and points to official alerts for the real thing.
  const warning: Weather["warning"] =
    rain24 >= 50 ? { kind: "pluie", level: "forte" }
    : rain24 >= 30 ? { kind: "pluie", level: "vigilance" }
    : thunder && rain24 >= 10 ? { kind: "orage", level: "vigilance" }
    : max24 >= 37 ? { kind: "chaleur", level: "vigilance" }
    : null;
  const sym = first.data.next_1_hours?.summary.symbol_code ?? first.data.next_6_hours?.summary.symbol_code ?? "cloudy";
  return {
    updated: f.properties.meta.updated_at,
    now: { temp: Math.round(first.data.instant.details.air_temperature), symbol: sym, humidity: first.data.instant.details.relative_humidity ?? null, wind: first.data.instant.details.wind_speed ?? null },
    rain24: r1(rain24),
    today: { min: Math.round(Math.min(...temps24)), max: Math.round(max24) },
    days: days.slice(0, 6),
    warning,
  };
}

type L = { fr: string; en: string; icon: string };
/** MET Norway symbols (without _day/_night), worded for here. */
const SYMBOLS: Record<string, L> = {
  clearsky: { fr: "Ciel dégagé", en: "Clear sky", icon: "☀️" },
  fair: { fr: "Beau temps", en: "Fair", icon: "🌤️" },
  partlycloudy: { fr: "Partiellement nuageux", en: "Partly cloudy", icon: "⛅" },
  cloudy: { fr: "Nuageux", en: "Cloudy", icon: "☁️" },
  fog: { fr: "Brouillard", en: "Fog", icon: "🌫️" },
  lightrainshowers: { fr: "Averses légères", en: "Light showers", icon: "🌦️" },
  rainshowers: { fr: "Averses", en: "Showers", icon: "🌦️" },
  heavyrainshowers: { fr: "Fortes averses", en: "Heavy showers", icon: "🌧️" },
  lightrain: { fr: "Pluie faible", en: "Light rain", icon: "🌧️" },
  rain: { fr: "Pluie", en: "Rain", icon: "🌧️" },
  heavyrain: { fr: "Forte pluie", en: "Heavy rain", icon: "🌧️" },
};
export function symbolLabel(code: string): L {
  const b = base(code);
  if (/thunder/.test(b)) return { fr: "Orages", en: "Thunderstorms", icon: "⛈️" };
  return SYMBOLS[b] ?? (/rain|sleet|snow/.test(b) ? SYMBOLS.rain : SYMBOLS.cloudy);
}
/** Night symbols keep the moon. */
export function symbolIcon(code: string) {
  const b = base(code);
  if (/_night$/.test(code) && (b === "clearsky" || b === "fair")) return "🌙";
  return symbolLabel(code).icon;
}

export const WEATHER_SOURCE: WeatherSource = { label: "MET Norway", url: "https://api.met.no/", licence: "CC BY 4.0" };
/** Apple asks for its mark and this link wherever WeatherKit data is shown. */
export const APPLE_WEATHER_SOURCE: WeatherSource = { label: "Apple Weather", url: "https://developer.apple.com/weatherkit/data-source-attribution/", licence: null };

/**
 * The forecast for a point, kept 30 minutes by Next's fetch cache. Server only.
 * Apple WeatherKit first when its key is set (lib/weatherkit-server.ts), MET Norway otherwise or
 * when Apple does not answer.
 */
export async function fetchWeather(lat: number, lon: number): Promise<Weather | null> {
  try {
    const { fetchWeatherKit } = await import("./weatherkit-server");
    const f = await fetchWeatherKit(lat, lon);
    const w = f ? summarize(f) : null;
    if (w) return { ...w, source: APPLE_WEATHER_SOURCE };
  } catch {}
  const w = await fetchMet(lat, lon);
  return w ? { ...w, source: WEATHER_SOURCE } : null;
}

async function fetchMet(lat: number, lon: number): Promise<Weather | null> {
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`;
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "POLITIQUE/1.0 (+https://www.politique-ci.com)" },
      next: { revalidate: 1800 },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return summarize((await res.json()) as MetForecast);
  } catch {
    return null;
  }
}
