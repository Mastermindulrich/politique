import { createPrivateKey, sign as cryptoSign } from "node:crypto";
import { secretText } from "./native-push";
import { toMetForecast, type WeatherKitAnswer } from "./weatherkit";
import type { MetForecast } from "./weather";

/**
 * Apple WeatherKit, included in the Apple Developer Program (500,000 calls a month). Used for the
 * commune weather when its key is set on Vercel; MET Norway stays the fallback.
 *   WEATHERKIT_KEY         the .p8 key with WeatherKit enabled (Certificates, Identifiers & Profiles > Keys)
 *   WEATHERKIT_KEY_ID      its 10-character id
 *   WEATHERKIT_SERVICE_ID  the Services ID registered for WeatherKit (e.g. com.politiqueci.weather)
 *   APNS_TEAM_ID           the team (8MAGM65JVY), shared with push
 * The answer is kept 30 minutes by Next's fetch cache, like MET Norway's: a commune page costs
 * at most 48 calls a day per commune.
 */
export const weatherKitConfigured = () =>
  Boolean(process.env.WEATHERKIT_KEY && process.env.WEATHERKIT_KEY_ID && process.env.WEATHERKIT_SERVICE_ID && (process.env.WEATHERKIT_TEAM_ID || process.env.APNS_TEAM_ID));

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");
let jwt: { value: string; exp: number } | null = null;

function token() {
  const now = Math.floor(Date.now() / 1000);
  if (jwt && jwt.exp - now > 300) return jwt.value;
  const team = process.env.WEATHERKIT_TEAM_ID || process.env.APNS_TEAM_ID!;
  const service = process.env.WEATHERKIT_SERVICE_ID!;
  const head = b64url(JSON.stringify({ alg: "ES256", kid: process.env.WEATHERKIT_KEY_ID, id: `${team}.${service}` }));
  const exp = now + 3600;
  const body = b64url(JSON.stringify({ iss: team, iat: now, exp, sub: service }));
  const sig = cryptoSign("sha256", Buffer.from(`${head}.${body}`), { key: createPrivateKey(secretText(process.env.WEATHERKIT_KEY)), dsaEncoding: "ieee-p1363" });
  jwt = { value: `${head}.${body}.${b64url(sig)}`, exp };
  return jwt.value;
}

export async function fetchWeatherKit(lat: number, lon: number): Promise<MetForecast | null> {
  if (!weatherKitConfigured()) return null;
  const url = `https://weatherkit.apple.com/api/v1/weather/fr/${lat.toFixed(3)}/${lon.toFixed(3)}?dataSets=currentWeather,forecastHourly,forecastDaily&timezone=Africa/Abidjan&countryCode=CI`;
  try {
    const res = await fetch(url, { headers: { authorization: `Bearer ${token()}` }, next: { revalidate: 1800 }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) {
      console.error("weatherkit", res.status);
      return null;
    }
    const f = toMetForecast((await res.json()) as WeatherKitAnswer);
    return f.properties.timeseries.length ? f : null;
  } catch (e) {
    console.error("weatherkit", (e as Error).message);
    return null;
  }
}
