// Where each commune is (its centre, from Wikidata, rounded to about 100 m), for distances:
// the nearest town with an on-duty pharmacy, the weather of a commune. Built with the
// showcases (npm run communes writes data/communes/coords.json). No server or browser imports.
import coords from "../data/communes/coords.json" with { type: "json" };

const table = coords as unknown as Record<string, [number, number]>;

/** The centre of a commune, or null when it is unknown (diaspora "communes" have none). */
export function communeCoords(id: number | null | undefined): { lat: number; lon: number } | null {
  const c = id == null ? undefined : table[String(id)];
  return c ? { lat: c[0], lon: c[1] } : null;
}

/** Straight-line distance in km between two communes' centres (haversine), or null. */
export function distanceKm(a: number | null | undefined, b: number | null | undefined): number | null {
  const p = communeCoords(a), q = communeCoords(b);
  if (!p || !q) return null;
  const rad = Math.PI / 180;
  const dLat = (q.lat - p.lat) * rad, dLon = (q.lon - p.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p.lat * rad) * Math.cos(q.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Of the given communes, the ones closest to `from`, nearest first, with their distance. */
export function nearestCommunes(from: number, among: Iterable<number>, max = 3): { id: number; km: number }[] {
  const out: { id: number; km: number }[] = [];
  for (const id of new Set(among)) {
    if (id === from) continue;
    const km = distanceKm(from, id);
    if (km !== null) out.push({ id, km });
  }
  return out.sort((a, b) => a.km - b.km).slice(0, max);
}
