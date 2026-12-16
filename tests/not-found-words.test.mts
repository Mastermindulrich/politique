import { test } from "node:test";
import assert from "node:assert/strict";
import { handleWords, wordsFromPath } from "../lib/not-found-words.ts";
import { searchStatic } from "../lib/search-static.ts";

test("the broken address becomes search words", () => {
  assert.equal(wordsFromPath("/demarches/passport-biometrique"), "passport biometrique");
  assert.equal(wordsFromPath("/decouvertes/grand_bassam"), "grand bassam");
  assert.equal(wordsFromPath("/pharmacies"), "pharmacies");
  assert.equal(wordsFromPath("/p/839fad78-a5a4-4ac7-a8da-1f57d271f16c"), "");
  assert.equal(wordsFromPath("/elus/123"), "");
  assert.equal(wordsFromPath("/bibliotheque/constitution.pdf?x=1#a"), "constitution");
  assert.equal(wordsFromPath("/%E0%A4%A"), "%E0%A4%A");
  assert.ok(wordsFromPath("/a/" + "x".repeat(200)).length <= 60);
});

test("old or mistyped links lead to the right page through search", () => {
  const top = (q: string) => { const r = searchStatic(q, "fr"); return [...r.services, ...r.demarches, ...r.communes][0]?.href; };
  assert.equal(top(wordsFromPath("/demarches/passeport-biometrique")), "/demarches/passeport");
  assert.equal(top(wordsFromPath("/pharmacies-de-garde")), "/ma-commune/pharmacies");
  assert.equal(searchStatic(wordsFromPath("/communes/bonoua"), "fr").place?.name, "Bonoua");
});

test("handleWords turns a missing handle into search words", () => {
  assert.equal(handleWords("aya_k"), "aya k");
  assert.equal(handleWords("@Kone.Aya"), "Kone Aya");
  assert.equal(handleWords("x%2C(y)"), "x2Cy");
  assert.equal(handleWords("___"), "");
});
