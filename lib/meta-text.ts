/**
 * Search-result snippets. Google shows about 155-160 characters of a page's description;
 * a description cut in the middle of a word ("ligne Abidja") reads broken there and in link
 * previews. clipDescription keeps whole words and ends with "…" when it has to shorten.
 */
export function clipDescription(text: string, max = 158): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  const base = space > max * 0.6 ? cut.slice(0, space) : cut;
  return base.replace(/[\s,;:.·—–-]+$/u, "") + "…";
}
