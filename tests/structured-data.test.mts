import { test } from "node:test";
import assert from "node:assert/strict";
import { breadcrumbLd, demarcheLd, ldJson, websiteLd } from "../lib/structured-data.ts";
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
