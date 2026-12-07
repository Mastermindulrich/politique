// Builds data/communes/showcase.json: the editorial showcase of every commune
// (data/communes/editorial/*.json) merged with its public sources
// (data/communes/sources/<id>.json, fetched by the "Communes sources" workflow), the
// further sources of data/communes/extra/<id>.json ("Communes enrich" workflow: more
// Commons photos, Wikidata facts) and the enrichments of data/communes/enrich/*.json
// (story, key facts, strengths, notable people, more highlights and photos).
// Run with `npm run communes`.
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { communes, departmentById, regionById, slugify } from "../../lib/ci-geo.ts";

type Src = {
  id: number; name: string; title?: string; url?: string; wikidata?: string;
  coordinates?: { lat: number; lon: number } | null;
  population?: { value: number; year: string } | null;
  images?: { file: string; thumb: string; page: string; artist: string; license: string; licenseUrl?: string; description?: string; width?: number; height?: number }[];
};
type PhotoRef = string | { f: string; c?: string };
type Ed = {
  id: number; tagline: string; intro: string;
  highlights: { k: string; t: string; d: string; photo?: string }[];
  products?: string[]; events?: { t: string; when: string; d: string }[];
  photos?: PhotoRef[]; photoSources?: number[]; noWiki?: boolean; sources?: { l: string; u: string }[]; featured?: boolean;
  population?: { value: number; year: string; source: string };
};
/** Added to an editorial entry: list fields are appended, text fields replace. */
type Plus = Partial<Omit<Ed, "id">> & {
  id: number;
  story?: string[];
  facts?: { l: string; v: string }[];
  assets?: string[];
  people?: { n: string; d: string; u?: string }[];
};
type Extra = { images?: Src["images"]; facts?: { area_km2?: number; elevation_m?: number; website?: string; twinTowns?: string[] } };

const root = new URL("../../data/communes/", import.meta.url);
const KINDS = new Set(["site", "culture", "saveurs", "fete", "nature", "economie", "artisanat"]);
const eds = new Map<number, Ed>();
for (const f of readdirSync(new URL("editorial/", root)).filter((f) => f.endsWith(".json")).sort()) {
  for (const e of JSON.parse(readFileSync(new URL(`editorial/${f}`, root), "utf8")) as Ed[]) {
    if (eds.has(e.id)) throw new Error(`duplicate commune ${e.id} in ${f}`);
    eds.set(e.id, e);
  }
}

const plus = new Map<number, Plus>();
if (existsSync(new URL("enrich/", root))) {
  for (const f of readdirSync(new URL("enrich/", root)).filter((f) => f.endsWith(".json")).sort()) {
    for (const e of JSON.parse(readFileSync(new URL(`enrich/${f}`, root), "utf8")) as Plus[]) {
      if (plus.has(e.id)) throw new Error(`duplicate enrichment ${e.id} in ${f}`);
      plus.set(e.id, e);
    }
  }
}
const readExtra = (id: number): Extra => {
  const f = new URL(`extra/${id}.json`, root);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
};
// Straight-line distance, to place a commune for readers who don't know it.
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
};
const ABIDJAN = { lat: 5.3236, lon: -4.0197 }; // Le Plateau

const problems: string[] = [];
const out = [];
for (const c of communes) {
  const d = departmentById.get(c.departmentId)!;
  const r = regionById.get(d.regionId)!;
  if (r.id === 34) continue; // diaspora
  const base = eds.get(c.id);
  if (!base) { problems.push(`missing editorial: ${c.id} ${c.name}`); continue; }
  const p = plus.get(c.id);
  const e: Ed = !p ? base : {
    ...base,
    tagline: p.tagline ?? base.tagline,
    intro: p.intro ?? base.intro,
    highlights: [...base.highlights, ...(p.highlights ?? [])],
    products: [...new Set([...(base.products ?? []), ...(p.products ?? [])])],
    events: [...(base.events ?? []), ...(p.events ?? [])],
    photos: [...(base.photos ?? []), ...(p.photos ?? [])],
    photoSources: [...(base.photoSources ?? []), ...(p.photoSources ?? [])],
    sources: [...(base.sources ?? []), ...(p.sources ?? [])],
    featured: p.featured ?? base.featured,
    population: p.population ?? base.population,
  };
  const x = readExtra(c.id);
  const srcFile = new URL(`sources/${c.id}.json`, root);
  const s: Src = existsSync(srcFile) ? JSON.parse(readFileSync(srcFile, "utf8")) : { id: c.id, name: c.name };
  // Editorial files name a photo with or without its "Fichier:" / "File:" prefix.
  const bare = (f: string) => f.replace(/^(Fichier|File):/, "");
  // noWiki: the article found for this name is about something else; keep nothing from it.
  if (e.noWiki) { s.url = undefined; s.images = []; s.population = null; s.coordinates = null; }
  const pool = [...(s.images ?? []), ...(e.noWiki ? [] : (x.images ?? []))];
  // A photo of this commune that is filed under a neighbour's article.
  for (const other of e.photoSources ?? []) pool.push(...((JSON.parse(readFileSync(new URL(`sources/${other}.json`, root), "utf8")) as Src).images ?? []), ...(readExtra(other).images ?? []));
  const byFile = new Map(pool.map((i) => [bare(i.file), i]));
  const seenPhotos = new Set<string>();
  const photos = (e.photos ?? []).filter((p) => {
    const f = bare(typeof p === "string" ? p : p.f);
    if (seenPhotos.has(f)) { problems.push(`${c.name}: photo listed twice ${f}`); return false; }
    seenPhotos.add(f);
    return true;
  }).map((p) => {
    const ref = typeof p === "string" ? { f: p } : p;
    const im = byFile.get(bare(ref.f));
    if (!im) { problems.push(`${c.name}: unknown photo ${ref.f}`); return null; }
    return { file: im.file, thumb: im.thumb, page: im.page, artist: im.artist || (im.file.startsWith("Openverse:") ? (im as { provider?: string }).provider || "Openverse" : "Wikimedia Commons"), license: im.license, licenseUrl: im.licenseUrl || undefined, caption: ref.c, width: im.width, height: im.height };
  }).filter(Boolean);
  const highlights = e.highlights.map((h) => {
    if (!KINDS.has(h.k)) problems.push(`${c.name}: unknown kind ${h.k}`);
    const photo = h.photo ? photos.findIndex((p) => bare(p!.file) === bare(h.photo!)) : -1;
    if (h.photo && photo < 0) problems.push(`${c.name}: highlight photo not in photos: ${h.photo}`);
    return { k: h.k, t: h.t, d: h.d, ...(photo >= 0 ? { photo } : {}) };
  });
  if (e.tagline.length > 90) problems.push(`${c.name}: tagline too long`);
  const sources = [...(e.sources ?? [])];
  if (s.url && !sources.some((x) => x.u === s.url)) sources.unshift({ l: `Wikipédia : ${s.title}`, u: s.url });
  let population = e.population ? { value: e.population.value, year: e.population.year } : null;
  if (!population && s.population && s.population.value > 0) {
    population = { value: s.population.value, year: s.population.year };
    if (s.wikidata) sources.push({ l: "Wikidata (population)", u: `https://www.wikidata.org/wiki/${s.wikidata}` });
  }
  if (e.population) sources.push({ l: e.population.source, u: "" });
  const coords = s.coordinates ? { lat: s.coordinates.lat, lon: s.coordinates.lon } : null;
  // Key facts: the enrichment's own, then what Wikidata adds, then the distance to Abidjan.
  const facts = [...(p?.facts ?? [])];
  const has = (l: string) => facts.some((f) => f.l === l);
  const wf = e.noWiki ? {} : (x.facts ?? {});
  // Wikidata's area and altitude often describe the department or are wrong, so they are
  // only shown when the enrichment states them (from the article text).
  if (wf.twinTowns?.length && !has("Jumelages")) facts.push({ l: "Jumelages", v: wf.twinTowns.join(", ") });
  if (coords && r.id !== 1 && !has("Depuis Abidjan")) facts.push({ l: "Depuis Abidjan", v: `${Math.round(km(ABIDJAN, coords) / 5) * 5} km à vol d'oiseau` });
  for (const w of p?.people ?? []) if (w.u && !/^https:\/\//.test(w.u)) problems.push(`${c.name}: bad link for ${w.n}`);
  out.push({
    id: c.id, slug: slugify(c.name), name: c.name, department: d.name, region: r.name, district: r.district,
    tagline: e.tagline, intro: e.intro, highlights, products: e.products ?? [], events: e.events ?? [],
    photos, population, coords,
    story: p?.story ?? [], facts, assets: p?.assets ?? [], people: p?.people ?? [],
    sources: sources.filter((x) => x.u || x.l), ...(e.featured ? { featured: true } : {}),
  });
}
const slugs = new Set<string>();
for (const o of out) { if (slugs.has(o.slug)) problems.push(`duplicate slug ${o.slug}`); slugs.add(o.slug); }

writeFileSync(new URL("showcase.json", root), JSON.stringify(out) + "\n");
// Small id -> [lat, lon] map for distance lookups (nearest on-duty pharmacy, weather), so pages
// that only need a position do not load the whole showcase. When Wikidata gives no position,
// the centre already in coords.json (from the commune's Wikipedia article) is kept.
{
  const coordsFile = new URL("coords.json", root);
  const kept: Record<string, [number, number]> = existsSync(coordsFile) ? JSON.parse(readFileSync(coordsFile, "utf8")) : {};
  const coords: Record<string, [number, number]> = {};
  for (const o of out as { id: number; coords: { lat: number; lon: number } | null }[]) {
    const c = o.coords ? [Math.round(o.coords.lat * 1000) / 1000, Math.round(o.coords.lon * 1000) / 1000] as [number, number] : kept[String(o.id)];
    if (c) coords[String(o.id)] = c;
    else problems.push(`no position for commune ${o.id}`);
  }
  writeFileSync(coordsFile, JSON.stringify(coords));
}
console.log(`${out.length} showcases, ${out.reduce((a, o) => a + o.photos.length, 0)} photos`);
if (problems.length) {
  console.log(problems.join("\n"));
  if (process.argv.includes("--strict")) process.exit(1);
}
