/**
 * Dates and times as text, for screens that draw many of them (a conversation, a feed, a search).
 *
 * `date.toLocaleString(locale, options)` builds a new formatter at each call, and building one is
 * slow: a conversation of 100 messages asked for hundreds of them each time it was drawn, so at
 * every key typed. Here each formatter is built once and kept, which gives the same text.
 */
const kept = new Map<string, Intl.DateTimeFormat>();

export function dateText(date: string | number | Date, lang: "fr" | "en", options: Intl.DateTimeFormatOptions): string {
  const key = lang + JSON.stringify(options);
  let f = kept.get(key);
  if (!f) kept.set(key, (f = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", options)));
  const d = date instanceof Date ? date : new Date(date);
  // toLocaleString answers this for a date that cannot be read; the formatter throws.
  return Number.isNaN(d.getTime()) ? "Invalid Date" : f.format(d);
}
