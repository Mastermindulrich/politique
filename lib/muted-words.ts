/** Muted words, compared the way the database does (0020_feed_controls.sql): lower case, no accents, whole words. */
export function normalizeWord(w: string) {
  return w.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/^[#@]+/, "");
}

export function hasMutedWord(text: string, words: string[]) {
  if (!words.length || !text) return false;
  const clean = ` ${normalizeWord(text)} `;
  return words.some((w) => {
    const esc = w.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
    return new RegExp(`[^\\p{L}\\p{N}_]${esc}[^\\p{L}\\p{N}_]`, "u").test(clean);
  });
}
