// Pure checks for the commune weather card, on a saved MET Norway answer for Abidjan
// (7 December 2026, 11:18 UTC). Run: node --experimental-strip-types tests/weather.test.mts
import { readFileSync } from "node:fs";
const { summarize, symbolLabel, symbolIcon } = await import("../lib/weather.ts");

let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };
const f = JSON.parse(readFileSync(new URL("./fixtures/metno-abidjan.json", import.meta.url), "utf8"));

const w = summarize(f, new Date("2026-12-07T13:10:00Z"))!;
ok(w, "summarized");
ok(w.now.temp === 30, `temperature now ${w.now.temp}`);
ok(w.rain24 >= 0 && w.rain24 < 200, `rain over 24 h ${w.rain24}`);
ok(w.today.min <= w.today.max, "min <= max");
ok(w.days.length >= 5 && w.days[0].date === "2026-12-07", `days from today (${w.days.map((d) => d.date).join(",")})`);
ok(w.days.every((d) => d.symbol && !/_day|_night/.test(d.symbol)), "day symbols without day/night suffix");

// Warnings from made-up series: 60 mm in a day, then a hot dry day.
const step = (h: number, temp: number, mm: number, sym = "rain") => ({ time: new Date(Date.UTC(2026, 11, 7, h)).toISOString().replace(".000", ""), data: { instant: { details: { air_temperature: temp } }, next_1_hours: { summary: { symbol_code: sym }, details: { precipitation_amount: mm } } } });
const series = (fn: (h: number) => ReturnType<typeof step>) => ({ properties: { meta: { updated_at: "2026-12-07T00:00:00Z" }, timeseries: Array.from({ length: 24 }, (_, h) => fn(h)) } });
ok(summarize(series((h) => step(h, 26, 2.5)), new Date("2026-12-07T00:30:00Z"))!.warning?.level === "forte", "60 mm is a strong rain warning");
ok(summarize(series((h) => step(h, 26, 1.5)), new Date("2026-12-07T00:30:00Z"))!.warning?.level === "vigilance", "36 mm is a rain watch");
ok(summarize(series((h) => step(h, h === 14 ? 38 : 30, 0, "clearsky_day")), new Date("2026-12-07T00:30:00Z"))!.warning?.kind === "chaleur", "38 °C is a heat watch");
ok(summarize(series((h) => step(h, 30, 0.1, "fair_day")), new Date("2026-12-07T00:30:00Z"))!.warning === null, "a fine day has no warning");
ok(summarize({ properties: { meta: { updated_at: "" }, timeseries: [] } }) === null, "empty answer gives nothing");

ok(symbolLabel("heavyrainandthunder").fr === "Orages", "thunder");
ok(symbolLabel("lightrainshowers_day").fr === "Averses légères", "showers");
ok(symbolIcon("clearsky_night") === "🌙", "night moon");
console.log(`weather: ${passed} checks passed`);

// Apple WeatherKit answers are turned into MET-shaped steps and summarized the same way.
const { toMetForecast, wkSymbol } = await import("../lib/weatherkit.ts");
const hours = Array.from({ length: 30 }, (_, h) => ({ forecastStart: new Date(Date.UTC(2026, 11, 7, h)).toISOString(), temperature: h === 14 ? 31 : 27, precipitationAmount: h === 15 ? 4 : 0, conditionCode: h === 15 ? "Rain" : "PartlyCloudy", daylight: h > 6 && h < 19, humidity: 0.8, windSpeed: 18 }));
const wk = toMetForecast({ currentWeather: { asOf: "2026-12-07T00:10:00Z", temperature: 26.6, humidity: 0.84, windSpeed: 10.8, conditionCode: "MostlyClear", daylight: false }, forecastHourly: { hours }, forecastDaily: { days: [{ forecastStart: "2026-12-07T00:00:00Z", conditionCode: "Thunderstorms" }, { forecastStart: "2026-12-08T00:00:00Z", conditionCode: "Clear" }] } });
const ww = summarize(wk, new Date("2026-12-07T00:30:00Z"))!;
ok(ww && ww.now.temp === 27, `WeatherKit now ${ww?.now.temp}`);
ok(ww.now.symbol === "fair_night" && ww.now.humidity === 84 && ww.now.wind === 3, `WeatherKit now details ${JSON.stringify(ww.now)}`);
ok(ww.today.max === 31 && ww.rain24 === 4, `WeatherKit day ${ww.today.max} ${ww.rain24}`);
ok(ww.days[0].symbol === "rainandthunder", `WeatherKit day look ${ww.days[0].symbol}`);
ok(wkSymbol("HeavyRain") === "heavyrain" && wkSymbol("Haze") === "fog" && symbolLabel(wkSymbol("ScatteredThunderstorms")).fr === "Orages", "WeatherKit codes");
console.log(`weatherkit: checks passed`);
