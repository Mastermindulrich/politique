// Stickers for direct messages. They ship with the site (public/stickers/), so sending one
// stores only its id in messages.media: { type: "sticker", id: "noto/1f602" }.
// Safe to import from server and client code. To add one, add it here and run `npm run stickers`.

const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

/**
 * Animated emoji (Noto Emoji animations by Google, CC BY 4.0), stored as small Lottie files.
 * [file code, the emoji it animates]
 */
export const NOTO_STICKERS: [string, string][] = [
  ["1f602", "😂"], ["1f923", "🤣"], ["1f60d", "😍"], ["1f970", "🥰"], ["1f618", "😘"], ["1f60a", "😊"],
  ["1f601", "😁"], ["1f60e", "😎"], ["1f973", "🥳"], ["1f917", "🤗"], ["1f607", "😇"], ["1f605", "😅"],
  ["1f914", "🤔"], ["1f644", "🙄"], ["1f62e", "😮"], ["1f631", "😱"], ["1f92f", "🤯"], ["1f97a", "🥺"],
  ["1f622", "😢"], ["1f62d", "😭"], ["1f621", "😡"], ["1f634", "😴"], ["1fae1", "🫡"], ["1f440", "👀"],
  ["1f44d", "👍"], ["1f44f", "👏"], ["1f64c", "🙌"], ["1f64f", "🙏"], ["1f4aa", "💪"], ["1f44b", "👋"],
  ["1f91d", "🤝"], ["1f91e", "🤞"], ["2764-fe0f", "❤️"], ["1f525", "🔥"], ["1f389", "🎉"], ["2728", "✨"],
  ["1f4af", "💯"],
];

export type PolitiqueSticker = {
  name: string;
  fr: string;
  /** What it means, for screen readers and English readers. */
  en: string;
  look: "orange" | "green" | "light" | "dark";
  icon: "check" | "heart" | "star" | "ballot" | "mark" | "hand" | "sun" | "moon" | "bolt";
};

/** POLITIQUE's own stickers: everyday Ivorian expressions and civic ones, in the brand colours. */
export const POLITIQUE_STICKERS: PolitiqueSticker[] = [
  { name: "akwaba", fr: "Akwaba !", en: "Welcome!", look: "orange", icon: "sun" },
  { name: "on-est-ensemble", fr: "On est ensemble", en: "We're in this together", look: "green", icon: "hand" },
  { name: "cest-valide", fr: "C'est validé", en: "Approved", look: "light", icon: "check" },
  { name: "y-a-pas-drap", fr: "Y a pas drap", en: "No problem", look: "dark", icon: "star" },
  { name: "ca-va-aller", fr: "Ça va aller", en: "It'll be fine", look: "green", icon: "heart" },
  { name: "bonne-arrivee", fr: "Bonne arrivée", en: "Welcome home", look: "light", icon: "sun" },
  { name: "merci", fr: "Merci beaucoup", en: "Thank you so much", look: "orange", icon: "heart" },
  { name: "bravo", fr: "Bravo !", en: "Well done!", look: "dark", icon: "star" },
  { name: "allez-voter", fr: "Allez voter !", en: "Go vote!", look: "orange", icon: "ballot" },
  { name: "ma-voix-compte", fr: "Ma voix compte", en: "My vote counts", look: "green", icon: "ballot" },
  { name: "daccord", fr: "Je suis d'accord", en: "I agree", look: "light", icon: "check" },
  { name: "cest-comment", fr: "C'est comment ?", en: "How's it going?", look: "dark", icon: "bolt" },
  { name: "bon-courage", fr: "Bon courage", en: "Good luck", look: "green", icon: "star" },
  { name: "respect", fr: "Respect", en: "Respect", look: "orange", icon: "mark" },
  { name: "felicitations", fr: "Félicitations !", en: "Congratulations!", look: "light", icon: "star" },
  { name: "bonne-nuit", fr: "Bonne nuit", en: "Good night", look: "dark", icon: "moon" },
];

export type StickerPack = { key: "noto" | "politique"; items: { id: string; label: string; emoji?: string }[] };

export function stickerPacks(lang: "fr" | "en"): StickerPack[] {
  return [
    { key: "politique", items: POLITIQUE_STICKERS.map((s) => ({ id: `politique/${s.name}`, label: lang === "fr" ? s.fr : s.en })) },
    { key: "noto", items: NOTO_STICKERS.map(([code, emoji]) => ({ id: `noto/${code}`, label: emoji, emoji })) },
  ];
}

const ID = /^(noto|politique)\/([a-z0-9-]{1,40})$/;

/** Where a sticker's file is: a Lottie animation (noto) or a picture (politique). Null if unknown. */
export function stickerFile(id: string): { kind: "lottie" | "image"; src: string; emoji?: string; label: string } | null {
  const m = ID.exec(id);
  if (!m) return null;
  if (m[1] === "noto") {
    const hit = NOTO_STICKERS.find(([code]) => code === m[2]);
    return hit ? { kind: "lottie", src: `${base}/stickers/noto/${hit[0]}.json`, emoji: hit[1], label: hit[1] } : null;
  }
  const s = POLITIQUE_STICKERS.find((x) => x.name === m[2]);
  return s ? { kind: "image", src: `${base}/stickers/politique/${s.name}.webp`, label: s.fr } : null;
}

/** A still picture for a Noto sticker (the system's own emoji is drawn instead). */
export function stickerEmoji(id: string) {
  return stickerFile(id)?.emoji ?? null;
}
