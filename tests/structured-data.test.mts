import { test } from "node:test";
import assert from "node:assert/strict";
import { breadcrumbLd, demarcheLd, ldJson, placeLd, websiteLd } from "../lib/structured-data.ts";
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
