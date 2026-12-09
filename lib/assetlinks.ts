/**
 * Certificate fingerprints for Android App Links (app/.well-known/assetlinks.json), read from text
 * typed by hand: with or without colons, any case, separated by commas, spaces or new lines.
 * Anything that is not a SHA-256 fingerprint is dropped.
 */
export function fingerprints(raw: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (raw ?? "").split(/[\s,;]+/)) {
    const hex = part.replace(/:/g, "").toUpperCase();
    if (!/^[0-9A-F]{64}$/.test(hex)) continue;
    const print = hex.match(/../g)!.join(":");
    if (!out.includes(print)) out.push(print);
  }
  return out;
}
