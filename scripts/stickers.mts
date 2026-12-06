// Builds the message stickers listed in lib/stickers.ts into public/stickers/.
//   noto/<code>.json       Noto Emoji animations (Google, CC BY 4.0), downloaded and minified
//   politique/<name>.webp  POLITIQUE's own stickers, drawn here in HTML and photographed
// Run: npm run stickers   (needs network access to fonts.gstatic.com and Playwright's Chromium)
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import sharp from "sharp";
import { NOTO_STICKERS, POLITIQUE_STICKERS, type PolitiqueSticker } from "../lib/stickers.ts";

// Playwright is not a dependency of the site: use the copy installed on the machine.
const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const root = new URL("../", import.meta.url);
const out = (p: string) => new URL(`public/stickers/${p}`, root);
mkdirSync(out("noto/"), { recursive: true });
mkdirSync(out("politique/"), { recursive: true });

// --- 1. Animated emoji -----------------------------------------------------------------
const round = (v: unknown): unknown => {
  if (typeof v === "number") return Math.round(v * 100) / 100;
  if (Array.isArray(v)) return v.map(round);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "nm" || k === "mn" ? undefined : round(x)]).filter(([, x]) => x !== undefined));
  return v;
};
for (const [code] of NOTO_STICKERS) {
  const dest = out(`noto/${code}.json`);
  if (existsSync(dest) && !process.argv.includes("--force")) continue;
  const res = await fetch(`https://fonts.gstatic.com/s/e/notoemoji/latest/${code.replace(/-/g, "_")}/lottie.json`);
  if (!res.ok) throw new Error(`${code}: ${res.status}`);
  writeFileSync(dest, JSON.stringify(round(await res.json())));
  console.log("noto", code);
}

// --- 2. POLITIQUE stickers ----------------------------------------------------------------
const font = (f: string) => readFileSync(new URL(`lib/og/fonts/${f}`, root)).toString("base64");
const looks: Record<PolitiqueSticker["look"], { bg: string; fg: string; accent: string }> = {
  orange: { bg: "#F07C00", fg: "#FFFFFF", accent: "#FFE3BF" },
  green: { bg: "#0A7A4A", fg: "#FFFFFF", accent: "#CFF2DE" },
  light: { bg: "#FAF8F4", fg: "#16181C", accent: "#F07C00" },
  dark: { bg: "#16181C", fg: "#FFFFFF", accent: "#F5A623" },
};
const icons: Record<PolitiqueSticker["icon"], string> = {
  check: `<circle cx="32" cy="32" r="28" fill="#0A7A4A"/><path d="M18 33l9 9 19-20" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
  heart: `<path d="M32 56S6 41 6 22a13 13 0 0 1 26-4 13 13 0 0 1 26 4c0 19-26 34-26 34z" fill="#E8344E" stroke="#fff" stroke-width="3"/>`,
  star: `<path d="M32 4l8.5 17.6 19.3 2.6-14 13.5 3.4 19.2L32 47.7 14.8 56.9l3.4-19.2-14-13.5 19.3-2.6z" fill="#FFC531" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>`,
  ballot: `<rect x="8" y="30" width="48" height="28" rx="5" fill="#fff" stroke="#16181C" stroke-width="3"/><rect x="20" y="28" width="24" height="5" rx="2" fill="#16181C"/><rect x="21" y="6" width="22" height="26" rx="3" fill="#fff" stroke="#16181C" stroke-width="3" transform="rotate(-8 32 19)"/><path d="M25 19l4 4 8-9" fill="none" stroke="#0A7A4A" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" transform="rotate(-8 32 19)"/>`,
  mark: `<circle cx="32" cy="32" r="29" fill="#16181C"/>${[[-150, 18], [-120, 18], [-90, 18], [-60, 18], [-30, 18]].map(([a], i) => `<circle cx="${32 + 18 * Math.cos((a * Math.PI) / 180)}" cy="${40 + 18 * Math.sin((a * Math.PI) / 180)}" r="5" fill="${i < 2 ? "#F07C00" : i > 2 ? "#0A7A4A" : "#fff"}"/>`).join("")}<rect x="26" y="37" width="12" height="8" rx="2.5" fill="#fff"/>`,
  hand: `<path d="M20 58c-6-4-12-14-12-22 0-3 4-4 6-1l6 8V12a4 4 0 0 1 8 0v18-22a4 4 0 0 1 8 0v22-18a4 4 0 0 1 8 0v20-14a4 4 0 0 1 8 0v24c0 10-6 18-14 18z" fill="#FFC531" stroke="#16181C" stroke-width="3" stroke-linejoin="round"/>`,
  sun: `<circle cx="32" cy="32" r="13" fill="#FFC531" stroke="#fff" stroke-width="3"/>${Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return `<line x1="${32 + 19 * Math.cos(a)}" y1="${32 + 19 * Math.sin(a)}" x2="${32 + 28 * Math.cos(a)}" y2="${32 + 28 * Math.sin(a)}" stroke="#FFC531" stroke-width="5" stroke-linecap="round"/>`; }).join("")}`,
  moon: `<path d="M44 6a26 26 0 1 0 14 40A22 22 0 0 1 44 6z" fill="#FFE08A" stroke="#fff" stroke-width="3"/><circle cx="14" cy="14" r="3" fill="#fff"/><circle cx="54" cy="22" r="2" fill="#fff"/>`,
  phone: `<rect x="17" y="4" width="30" height="56" rx="7" fill="#16181C" stroke="#fff" stroke-width="3"/><rect x="21" y="11" width="22" height="38" rx="2" fill="#7FD1AE"/><circle cx="32" cy="54" r="2.5" fill="#fff"/><path d="M50 14a12 12 0 0 1 0 16M55 9a19 19 0 0 1 0 26" fill="none" stroke="#F07C00" stroke-width="3.5" stroke-linecap="round"/>`,
  gift: `<rect x="8" y="26" width="48" height="32" rx="4" fill="#E8344E" stroke="#fff" stroke-width="3"/><rect x="5" y="17" width="54" height="12" rx="3" fill="#F25C73" stroke="#fff" stroke-width="3"/><rect x="28" y="17" width="8" height="41" fill="#FFC531"/><path d="M32 17c-4-10-16-12-16-4s12 4 16 4c4 0 16 4 16-4s-12-6-16 4z" fill="#FFC531" stroke="#fff" stroke-width="2.5"/>`,
  flame: `<path d="M32 4c4 12 18 18 18 34a18 18 0 0 1-36 0c0-9 5-14 9-18 0 7 3 10 6 11-2-10 1-19 3-27z" fill="#FF6A1A" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><path d="M32 30c2 7 9 10 9 18a9 9 0 0 1-18 0c0-6 5-9 9-18z" fill="#FFC531"/>`,
  chat: `<path d="M8 12h48a4 4 0 0 1 4 4v26a4 4 0 0 1-4 4H28L16 56V46H8a4 4 0 0 1-4-4V16a4 4 0 0 1 4-4z" fill="#fff" stroke="#16181C" stroke-width="3" stroke-linejoin="round"/><circle cx="20" cy="29" r="3.5" fill="#F07C00"/><circle cx="32" cy="29" r="3.5" fill="#16181C"/><circle cx="44" cy="29" r="3.5" fill="#0A7A4A"/>`,
  car: `<path d="M6 40l5-14c1-3 3-5 7-5h28c4 0 6 2 7 5l5 14v10H6z" fill="#F07C00" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><path d="M15 32l3-7h28l3 7z" fill="#BFE6F5"/><circle cx="18" cy="50" r="6" fill="#16181C" stroke="#fff" stroke-width="2.5"/><circle cx="46" cy="50" r="6" fill="#16181C" stroke="#fff" stroke-width="2.5"/>`,
  plate: `<circle cx="32" cy="34" r="24" fill="#fff" stroke="#16181C" stroke-width="3"/><circle cx="32" cy="34" r="15" fill="#FFE08A"/><circle cx="27" cy="31" r="5" fill="#F07C00"/><circle cx="37" cy="37" r="4" fill="#0A7A4A"/><circle cx="35" cy="28" r="2.5" fill="#E8344E"/>`,
  megaphone: `<path d="M8 26h10l26-14v40L18 38H8z" fill="#fff" stroke="#16181C" stroke-width="3" stroke-linejoin="round"/><path d="M14 38l4 16h8l-3-16" fill="#F07C00" stroke="#16181C" stroke-width="3" stroke-linejoin="round"/><path d="M51 24a10 10 0 0 1 0 16M56 18a18 18 0 0 1 0 28" fill="none" stroke="#FFC531" stroke-width="4" stroke-linecap="round"/>`,
  question: `<circle cx="32" cy="32" r="28" fill="#F07C00" stroke="#fff" stroke-width="3"/><path d="M23 24a9 9 0 1 1 13 8c-3 2-4 3-4 7" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/><circle cx="32" cy="48" r="4" fill="#fff"/>`,
  tree: `<path d="M32 4l14 18h-7l12 15h-8l12 15H9l12-15h-8l12-15h-7z" fill="#0A7A4A" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><rect x="28" y="52" width="8" height="9" fill="#8B5A2B"/><circle cx="32" cy="5" r="4" fill="#FFC531"/><circle cx="26" cy="30" r="2.5" fill="#E8344E"/><circle cx="39" cy="42" r="2.5" fill="#FFC531"/><circle cx="24" cy="46" r="2.5" fill="#F07C00"/>`,
  laugh: `<circle cx="32" cy="32" r="28" fill="#FFC531" stroke="#fff" stroke-width="3"/><path d="M16 24l8 4-8 4M48 24l-8 4 8 4" fill="none" stroke="#16181C" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 38h34a17 17 0 0 1-34 0z" fill="#16181C"/><path d="M22 47a14 10 0 0 0 20 0" fill="#E8344E"/><path d="M8 30c-4 4-4 9 0 12M56 30c4 4 4 9 0 12" fill="none" stroke="#5BC0F8" stroke-width="4" stroke-linecap="round"/>`,
  trophy: `<path d="M14 4h36v18a18 18 0 0 1-36 0z" fill="#FFC531" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><path d="M14 9H5c0 11 5 17 11 17M50 9h9c0 11-5 17-11 17" fill="none" stroke="#FFC531" stroke-width="4"/><rect x="28" y="39" width="8" height="9" fill="#E0A200"/><rect x="16" y="47" width="32" height="13" rx="3" fill="#16181C" stroke="#fff" stroke-width="3"/><path d="M32 10l3 6.2 6.8.9-5 4.8 1.2 6.7-6-3.2-6 3.2 1.2-6.7-5-4.8 6.8-.9z" fill="#fff"/>`,
  repost: `<circle cx="32" cy="32" r="28" fill="#fff" stroke="#16181C" stroke-width="3"/><path d="M18 36V24h22M34 17l7 7-7 7M46 28v12H24M30 47l-7-7 7-7" fill="none" stroke="#0A7A4A" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
  cross: `<circle cx="32" cy="32" r="28" fill="#E8344E" stroke="#fff" stroke-width="3"/><path d="M21 21l22 22M43 21L21 43" stroke="#fff" stroke-width="7" stroke-linecap="round"/>`,
  letter: `<rect x="5" y="14" width="54" height="38" rx="5" fill="#fff" stroke="#16181C" stroke-width="3"/><path d="M7 17l25 19 25-19" fill="none" stroke="#16181C" stroke-width="3" stroke-linejoin="round"/><circle cx="48" cy="44" r="9" fill="#E8344E" stroke="#fff" stroke-width="2.5"/><path d="M48 49s-5-3-5-6a2.6 2.6 0 0 1 5-1 2.6 2.6 0 0 1 5 1c0 3-5 6-5 6z" fill="#fff"/>`,
  glasses: `<path d="M2 26h60" stroke="#16181C" stroke-width="4" stroke-linecap="round"/><path d="M4 26h25v8a12 12 0 0 1-12 12h-1A12 12 0 0 1 4 34zM35 26h25v8a12 12 0 0 1-12 12h-1a12 12 0 0 1-12-12z" fill="#16181C" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><path d="M10 31l6 0M41 31l6 0" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".7"/>`,
  bolt: `<path d="M36 4L10 36h18l-4 24 26-34H32z" fill="#FFC531" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>`,
};
const card = (s: PolitiqueSticker, i: number) => {
  const l = looks[s.look];
  const tilt = [-5, 4, -3, 5, -4, 3][i % 6];
  // Short words big; longer phrases wrap on two lines a little smaller.
  const size = s.fr.length <= 9 ? 60 : s.fr.length <= 14 ? 50 : 44;
  return `<div class="st" id="${s.name}"><div class="card" style="--bg:${l.bg};--fg:${l.fg};--ac:${l.accent};transform:rotate(${tilt}deg)">
    <span class="txt" style="font-size:${size}px">${s.fr.replace(/ ([!?])/g, "&nbsp;$1")}</span>
    <span class="flag"><i style="background:#F07C00"></i><i style="background:#fff"></i><i style="background:#0A7A4A"></i></span>
    <svg class="ic" viewBox="0 0 64 64">${icons[s.icon]}</svg>
  </div></div>`;
};
const html = `<!doctype html><html><head><style>
@font-face { font-family: G; src: url(data:font/ttf;base64,${font("SpaceGrotesk-Bold.ttf")}); }
html, body { margin: 0; background: transparent; }
.st { width: 320px; height: 320px; display: flex; align-items: center; justify-content: center; }
.card { position: relative; box-sizing: border-box; width: 252px; min-height: 160px; padding: 26px 34px 34px 22px; border-radius: 40px;
  background: var(--bg); color: var(--fg); border: 9px solid #fff;
  box-shadow: 0 10px 18px rgba(0,0,0,.22), 0 2px 4px rgba(0,0,0,.18); display: flex; flex-direction: column; justify-content: center; }
.txt { display: block; max-width: 100%; font-family: G; overflow-wrap: normal; word-break: normal; hyphens: none; line-height: .98; letter-spacing: -1.5px; text-wrap: balance; }
.flag { position: absolute; left: 26px; bottom: 16px; display: flex; gap: 0; border-radius: 4px; overflow: hidden; box-shadow: 0 0 0 1.5px rgba(0,0,0,.12); }
.flag i { width: 16px; height: 8px; display: block; }
.ic { position: absolute; right: -16px; top: -28px; width: 76px; height: 76px; filter: drop-shadow(0 4px 4px rgba(0,0,0,.25)); }
</style></head><body>${POLITIQUE_STICKERS.map(card).join("")}</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 320, height: 320 }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
// Shrink any phrase whose longest word does not fit the card.
await page.evaluate(() => {
  for (const el of Array.from(document.querySelectorAll<HTMLElement>(".txt"))) {
    let px = parseFloat(el.style.fontSize);
    while (el.scrollWidth > el.clientWidth + 1 && px > 24) el.style.fontSize = `${--px}px`;
  }
});
for (const s of POLITIQUE_STICKERS) {
  const png = await page.locator(`#${s.name}`).screenshot({ omitBackground: true });
  await sharp(png).resize(256, 256).webp({ quality: 88, alphaQuality: 90, effort: 6 }).toFile(out(`politique/${s.name}.webp`).pathname);
  console.log("politique", s.name);
}
await browser.close();
