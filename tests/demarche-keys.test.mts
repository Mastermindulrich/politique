// The words people type for a procedure reach it first, even when the official title uses others.
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchStatic, fold } from "@/lib/search-static";
import { demarches } from "@/lib/demarches";

const first = (q: string) => {
  const r = searchStatic(q, "fr");
  return [...r.services, ...r.demarches].find((h) => h.href.startsWith("/demarches/"))?.href;
};

test("common names of a procedure lead to it first", () => {
  const cases: [string, string][] = [
    ["carte de séjour", "/demarches/carte-resident"],
    ["titre de séjour", "/demarches/carte-resident"],
    ["residence permit", "/demarches/carte-resident"],
    ["B3", "/demarches/casier-judiciaire"],
    ["RCCM", "/demarches/creer-entreprise"],
    ["copie certifiée conforme", "/demarches/legalisation"],
    ["déclaration de naissance", "/demarches/declarer-naissance"],
  ];
  for (const [q, href] of cases) assert.equal(first(q), href, q);
});

test("keys are folded like the search and name only one procedure", () => {
  const seen = new Map<string, string>();
  for (const d of demarches) {
    if (!d.keys) continue;
    assert.equal(d.keys, fold(d.keys), `${d.id}: write keys without accents or punctuation`);
    for (const w of d.keys.split(" ").filter((w) => w.length > 3)) {
      if (["carte", "titre", "extrait", "copie", "declaration", "registre", "commerce", "certifier", "conforme", "card"].includes(w)) continue;
      assert.ok(!seen.has(w) || seen.get(w) === d.id, `"${w}" is a key of both ${seen.get(w)} and ${d.id}`);
      seen.set(w, d.id);
    }
  }
});

test("existing answers keep their place", () => {
  assert.equal(first("passeport"), "/demarches/passeport");
  assert.equal(first("casier judiciaire"), "/demarches/casier-judiciaire");
  assert.equal(first("cni"), "/demarches/carte-identite");
  assert.equal(first("carte grise"), "/demarches/permis-carte-grise");
});
