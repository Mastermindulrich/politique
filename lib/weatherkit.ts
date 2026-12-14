// Apple WeatherKit (REST) turned into the same shape as MET Norway's answer, so lib/weather.ts
// summarizes both the same way (warnings, days, symbols). No imports, so the tests run it on a
// saved answer. The request itself (signed with the WeatherKit key) is in lib/weatherkit-server.ts.
//
// Units: WeatherKit gives °C, mm and km/h; MET Norway gives °C, mm and m/s, and humidity in % (WeatherKit 0-1).

import type { MetForecast, MetTimestep } from "./weather";

type WkHour = { forecastStart: string; temperature?: number; precipitationAmount?: number; conditionCode?: string; daylight?: boolean; humidity?: number; windSpeed?: number };
type WkDay = { forecastStart: string; conditionCode?: string; daytimeForecast?: { conditionCode?: string } };
export type WeatherKitAnswer = {
  currentWeather?: { asOf?: string; metadata?: { readTime?: string }; temperature?: number; humidity?: number; windSpeed?: number; conditionCode?: string; daylight?: boolean; precipitationIntensity?: number };
  forecastHourly?: { hours?: WkHour[] };
  forecastDaily?: { days?: WkDay[] };
};

/** WeatherKit condition codes, worded as MET Norway symbols (the card already knows those). */
export function wkSymbol(code: string | undefined, daylight = true): string {
  const c = (code ?? "").toLowerCase();
  const night = daylight ? "_day" : "_night";
  if (/thunder|strongstorms|tropicalstorm|hurricane/.test(c)) return /isolated|scattered/.test(c) ? `rainshowersandthunder${night}` : "rainandthunder";
  if (c === "heavyrain") return "heavyrain";
  if (c === "rain") return "rain";
  if (c === "drizzle" || c === "freezingdrizzle") return "lightrain";
  if (c === "sunshowers") return `lightrainshowers${night}`;
  if (/foggy|haze|smoky|blowingdust/.test(c)) return "fog";
  if (c === "clear" || c === "hot") return `clearsky${night}`;
  if (c === "mostlyclear" || c === "breezy" || c === "windy") return `fair${night}`;
  if (c === "partlycloudy") return `partlycloudy${night}`;
  return "cloudy";
}

/**
 * Hour by hour, as MET Norway steps: each hour carries next_1_hours (its rain and look), and the
 * 06:00 step of each day carries next_12_hours with the day's look (what the card shows per day).
 */
export function toMetForecast(a: WeatherKitAnswer): MetForecast {
  const days = new Map<string, string>();
  for (const d of a.forecastDaily?.days ?? []) {
    const code = d.daytimeForecast?.conditionCode ?? d.conditionCode;
    if (d.forecastStart && code) days.set(d.forecastStart.slice(0, 10), wkSymbol(code, true));
  }
  const cur = a.currentWeather;
  const steps: MetTimestep[] = (a.forecastHourly?.hours ?? [])
    .filter((h) => typeof h.temperature === "number" && h.forecastStart)
    .map((h, i) => {
      const time = new Date(h.forecastStart).toISOString().replace(".000", "");
      const first = i === 0 && cur;
      const temp = first && typeof cur.temperature === "number" ? cur.temperature : h.temperature!;
      const hum = first ? cur.humidity : h.humidity;
      const wind = first ? cur.windSpeed : h.windSpeed;
      const sym = wkSymbol(first ? cur.conditionCode ?? h.conditionCode : h.conditionCode, first ? cur.daylight ?? h.daylight ?? true : h.daylight ?? true);
      const day = days.get(time.slice(0, 10));
      return {
        time,
        data: {
          instant: {
            details: {
              air_temperature: temp,
              ...(typeof hum === "number" ? { relative_humidity: Math.round(hum * 100) } : {}),
              ...(typeof wind === "number" ? { wind_speed: Math.round((wind / 3.6) * 10) / 10 } : {}),
            },
          },
          next_1_hours: { summary: { symbol_code: sym }, details: { precipitation_amount: h.precipitationAmount ?? 0 } },
          ...(time.slice(11, 13) === "06" && day ? { next_12_hours: { summary: { symbol_code: day } } } : {}),
        },
      };
    });
  return { properties: { meta: { updated_at: cur?.metadata?.readTime ?? cur?.asOf ?? new Date().toISOString() }, timeseries: steps } };
}
