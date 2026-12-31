import { sharedCache } from "@/lib/shared-cache";
import { APPLE_WEATHER_SOURCE, WEATHER_SOURCE, summarize, type MetForecast, type Weather } from "@/lib/weather";
import { fetchWeatherKit } from "@/lib/weatherkit-server";

/**
 * The forecast for a point, kept 30 minutes for everyone. Server only.
 * Apple WeatherKit first when its key is set (lib/weatherkit-server.ts), MET Norway otherwise or
 * when Apple does not answer. The whole forecast is kept, not the summary: "now" and "today" are
 * worked out when the card is shown. A failed read throws, so the last good forecast stays.
 */
const forecastAt = sharedCache(
  async (lat: number, lon: number): Promise<{ forecast: MetForecast; apple: boolean }> => {
    const apple = await fetchWeatherKit(lat, lon);
    if (apple) return { forecast: apple, apple: true };
    const res = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`, {
      headers: { "user-agent": "POLITIQUE/1.0 (+https://www.politique-ci.com)" },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`MET Norway answered ${res.status}`);
    return { forecast: (await res.json()) as MetForecast, apple: false };
  },
  ["forecast"],
  { revalidate: 1800 },
);

export async function fetchWeather(lat: number, lon: number): Promise<Weather | null> {
  try {
    const { forecast, apple } = await forecastAt(lat, lon);
    const w = summarize(forecast);
    return w && { ...w, source: apple ? APPLE_WEATHER_SOURCE : WEATHER_SOURCE };
  } catch {
    return null;
  }
}
