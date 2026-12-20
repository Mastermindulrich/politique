// Words for the share images that need no drawing (kept apart from lib/og.tsx so tests can load them).

const MONTHS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const frDay = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return { d: d === 1 ? "1er" : String(d), m: MONTHS_FR[m - 1] ?? "" };
};

/** "du 19 au 25 décembre", or "du 27 décembre au 2 janvier" across two months. */
export function weekSpan(from: string, to: string) {
  const a = frDay(from), b = frDay(to);
  return a.m === b.m ? `du ${a.d} au ${b.d} ${b.m}` : `du ${a.d} ${a.m} au ${b.d} ${b.m}`;
}
