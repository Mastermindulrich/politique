import { test } from "node:test";
import assert from "node:assert/strict";
import { breadcrumbLd, demarcheLd, ldJson, pharmaciesLd, placeLd, websiteLd } from "../lib/structured-data.ts";
import { showcases } from "../lib/communes.ts";
import { demarches } from "../lib/demarches.ts";

test("every procedure gives a HowTo with at least one step and absolute URLs", () => {
  for (const d of demarches) {
    const ld = demarcheLd(d, "fr") as { "@type": string; step: { text: string }[]; url: string };
    assert.equal(ld["@type"], "HowTo");
    assert.ok(ld.step.length >= 1 && ld.step.every((s) => s.text), d.id);
    assert.match(ld.url, /^https:\/\/[^/]+\/demarches\//);
  }
});

test("breadcrumbs are numbered from 1 with absolute links", () => {
  const ld = breadcrumbLd([{ name: "POLITIQUE", path: "/" }, { name: "Démarches", path: "/demarches" }]) as { itemListElement: { position: number; item: string }[] };
  assert.deepEqual(ld.itemListElement.map((i) => i.position), [1, 2]);
  assert.ok(ld.itemListElement.every((i) => i.item.startsWith("https://")));
});

test("the site has a name and a logo", () => {
  const [site, org] = websiteLd() as { name: string; logo?: string }[];
  assert.equal(site.name, "POLITIQUE");
  assert.match(org.logo ?? "", /icon-512\.png$/);
});

test("text can never close the script tag", () => {
  const out = ldJson({ name: "</script><script>alert(1)</script>" });
  assert.ok(!out.includes("</script"));
  assert.equal(JSON.parse(out).name, "</script><script>alert(1)</script>");
});

test("every commune showcase gives a place with its region, country and, when known, coordinates", () => {
  for (const s of showcases) {
    const ld = placeLd(s, "https://upload.wikimedia.org/x.jpg") as { "@type": string; url: string; address: { addressCountry: string; addressRegion: string }; geo?: { latitude: number }; image?: string };
    assert.equal(ld["@type"], "TouristDestination");
    assert.match(ld.url, /^https:\/\/[^/]+\/decouvertes\//);
    assert.equal(ld.address.addressCountry, "CI");
    assert.ok(ld.address.addressRegion, s.slug);
    assert.equal(Boolean(ld.geo), Boolean(s.coords), s.slug);
  }
  assert.equal((placeLd({ ...showcases[0]!, coords: null }, "/relative.jpg") as { image?: string }).image, undefined);
});

test("on-duty pharmacies: named places with phone, town and the week of duty", () => {
  const row = { id: "1", commune_id: null, zone: "COCODY - II PLATEAUX", name: "PHARMACIE DES II PLATEAUX", phone: "27 22 41 00 00", place: "Rue des Jardins", starts_on: "2026-12-12", ends_on: "2026-12-19", source_label: "x", source_url: null };
  const ld = pharmaciesLd([row, { ...row, id: "2", phone: null, place: null }]) as { numberOfItems: number; itemListElement: { position: number; item: Record<string, any> }[] };
  assert.equal(ld.numberOfItems, 2);
  const [a, b] = ld.itemListElement.map((i) => i.item);
  assert.equal(a["@type"], "Pharmacy");
  assert.equal(a.telephone, "27 22 41 00 00");
  assert.equal(a.address.addressCountry, "CI");
  assert.ok(a.address.addressLocality);
  assert.equal(a.openingHoursSpecification.validThrough, "2026-12-19");
  assert.ok(!("telephone" in b) && !("streetAddress" in b.address));
  assert.equal((pharmaciesLd(Array(300).fill(row)) as { itemListElement: unknown[] }).itemListElement.length, 250);
});

test("the home page data names POLITIQUE's own social accounts", () => {
  const org = websiteLd().find((l) => l["@type"] === "Organization");
  assert.deepEqual(org?.sameAs, [
    "https://www.facebook.com/1474890885713015",
    "https://www.instagram.com/politique_ci",
    "https://www.tiktok.com/@politiqueci225",
  ]);
});
