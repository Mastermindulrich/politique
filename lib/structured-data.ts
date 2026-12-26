// schema.org data that search engines read from public pages (JSON-LD).
// WebSite + Organization on the home page give Google the site's name and logo in results;
// BreadcrumbList shows "politique-ci.com › Démarches › Passeport" instead of a bare URL;
// HowTo describes a procedure's documents and steps.
// Only public, fixed content goes here (procedures, library texts), never members' data.
import type { Showcase } from "./communes";
import type { Demarche } from "./demarches";
import { site, social } from "./content";
import { pharmacyName, type Pharmacy } from "./everyday";
import { communeById } from "./ci-geo";

type Ld = Record<string, unknown>;

export const abs = (path: string) => new URL(path, site.origin).toString();

export function websiteLd(): Ld[] {
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: site.name,
      alternateName: ["POLITIQUE CI", "Politique-CI", "politique-ci.com"],
      url: abs("/"),
      inLanguage: ["fr", "en"],
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: site.name,
      alternateName: ["POLITIQUE CI", "Politique-CI"],
      url: abs("/"),
      logo: abs("/icons/icon-512.png"),
      email: site.contact,
      sameAs: social.map((s) => s.url),
      areaServed: { "@type": "Country", name: "Côte d'Ivoire" },
    },
  ];
}

export function breadcrumbLd(items: { name: string; path: string }[]): Ld {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: abs(it.path) })),
  };
}

export function demarcheLd(d: Demarche, lang: "fr" | "en"): Ld {
  const ld: Ld = {
    "@context": "https://schema.org",
    "@type": "HowTo",
    name: d.title,
    description: d.summary,
    inLanguage: lang,
    url: abs(`/demarches/${d.id}`),
    isBasedOn: d.source,
  };
  if (d.pieces?.length) ld.supply = d.pieces.map((name) => ({ "@type": "HowToSupply", name }));
  if (d.steps?.length) ld.step = d.steps.map((text, i) => ({ "@type": "HowToStep", position: i + 1, text }));
  else ld.step = [{ "@type": "HowToStep", position: 1, text: d.where || d.urlLabel, url: d.url }];
  return ld;
}

/**
 * A commune's showcase page: a place people can visit, with where it is (district, region,
 * coordinates) and the cover photo. Only the editorial content, never the town hall's own posts.
 */
export function placeLd(s: Pick<Showcase, "name" | "slug" | "tagline" | "region" | "district" | "coords">, image?: string): Ld {
  const ld: Ld = {
    "@context": "https://schema.org",
    "@type": "TouristDestination",
    name: s.name,
    description: s.tagline,
    url: abs(`/decouvertes/${s.slug}`),
    address: { "@type": "PostalAddress", addressLocality: s.name, addressRegion: s.region || s.district, addressCountry: "CI" },
  };
  if (s.coords) ld.geo = { "@type": "GeoCoordinates", latitude: s.coords.lat, longitude: s.coords.lon };
  if (image?.startsWith("https://")) ld.image = image;
  return ld;
}

/**
 * This week's on-duty pharmacies as a list of Pharmacy places: name, phone, town and the dates
 * of the duty, so a search for "pharmacie de garde Cocody" can show them. Only the public weekly
 * list (the same rows the page shows), capped so the page stays light.
 */
export function pharmaciesLd(rows: Pharmacy[], max = 250): Ld {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Pharmacies de garde",
    url: abs("/ma-commune/pharmacies"),
    numberOfItems: Math.min(rows.length, max),
    itemListElement: rows.slice(0, max).map((p, i) => {
      const town = (p.commune_id !== null ? communeById.get(p.commune_id)?.name : undefined) ?? pharmacyName(p.zone);
      const place: Ld = {
        "@type": "Pharmacy",
        name: pharmacyName(p.name),
        address: { "@type": "PostalAddress", ...(p.place ? { streetAddress: p.place } : {}), addressLocality: town, addressCountry: "CI" },
      };
      if (p.phone) place.telephone = p.phone;
      // The duty runs from Saturday 8 AM to the next Saturday 8 AM: open around the clock that week.
      place.openingHoursSpecification = { "@type": "OpeningHoursSpecification", opens: "00:00", closes: "23:59", validFrom: p.starts_on, validThrough: p.ends_on };
      return { "@type": "ListItem", position: i + 1, item: place };
    }),
  };
}

/** Serialise for a <script type="application/ld+json">: "<" is escaped so text can never close the tag. */
export function ldJson(data: Ld | Ld[]): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, (c) => (c === "\u2028" ? "\\u2028" : "\\u2029"));
}
