// schema.org data that search engines read from public pages (JSON-LD).
// WebSite + Organization on the home page give Google the site's name and logo in results;
// BreadcrumbList shows "politique-ci.com › Démarches › Passeport" instead of a bare URL;
// HowTo describes a procedure's documents and steps.
// Only public, fixed content goes here (procedures, library texts), never members' data.
import type { Demarche } from "./demarches";
import { site } from "./content";

type Ld = Record<string, unknown>;

export const abs = (path: string) => new URL(path, site.origin).toString();

export function websiteLd(): Ld[] {
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: site.name,
      alternateName: ["POLITIQUE CI", "politique-ci.com"],
      url: abs("/"),
      inLanguage: ["fr", "en"],
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: site.name,
      url: abs("/"),
      logo: abs("/icons/icon-512.png"),
      email: site.contact,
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

/** Serialise for a <script type="application/ld+json">: "<" is escaped so text can never close the tag. */
export function ldJson(data: Ld | Ld[]): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, (c) => (c === "\u2028" ? "\\u2028" : "\\u2029"));
}
