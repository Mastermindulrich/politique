// Builds public/emoji/emoji.json, the emoji picker's list, from emojibase-data (MIT).
// Every emoji up to Unicode 14 (shown by iPhones from iOS 15.4 and Android 12L), grouped like
// phone keyboards, with French and English words for the search and the five skin tones.
// Run: npm run emoji
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

type Skin = { emoji: string; tone?: number | number[]; version: number };
type Row = { emoji: string; label: string; tags?: string[]; group?: number; order?: number; version: number; hexcode: string; skins?: Skin[] };
type FrRow = { hexcode: string; label: string; tags?: string[] };

const require = createRequire(import.meta.url);
const en = require("emojibase-data/en/data.json") as Row[];
const fr = new Map((require("emojibase-data/fr/compact.json") as FrRow[]).map((r) => [r.hexcode, r]));

const MAX_VERSION = 14;
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Group numbers of emojibase; 2 is the skin tone components, never shown on their own.
const GROUPS = [0, 1, 3, 4, 5, 6, 7, 8, 9];

const groups = GROUPS.map((g) => {
  const rows = en.filter((r) => r.group === g && r.version <= MAX_VERSION).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  // Côte d'Ivoire first among the flags.
  if (g === 9) rows.sort((a, b) => Number(b.emoji === "🇨🇮") - Number(a.emoji === "🇨🇮"));
  return {
    g,
    e: rows.map((r) => {
      const f = fr.get(r.hexcode);
      const words = Array.from(new Set([f?.label, ...(f?.tags ?? []), r.label, ...(r.tags ?? [])].filter(Boolean).map((w) => fold(w!)))).join("|");
      const skins = (r.skins ?? []).filter((s) => typeof s.tone === "number" && s.version <= MAX_VERSION).sort((a, b) => (a.tone as number) - (b.tone as number)).map((s) => s.emoji);
      return skins.length === 5 ? [r.emoji, words, skins] : [r.emoji, words];
    }),
  };
});

mkdirSync(new URL("../public/emoji/", import.meta.url), { recursive: true });
writeFileSync(new URL("../public/emoji/emoji.json", import.meta.url), JSON.stringify({ v: 1, groups }));
console.log(groups.map((x) => `${x.g}:${x.e.length}`).join(" "));
