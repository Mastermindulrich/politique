// Each town with an on-duty list has its own search title and address ("Pharmacies de garde à
// Bouaké"); a town that falls back to its neighbours' lists stays out of search engines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { communeParam, pharmacyMeta, PHARMACIES_PATH } from "@/lib/pharmacy-meta";

const known = (id: number) => id === 97 || id === 10;

test("commune param: known id, empty = all, anything else = not asked", () => {
  assert.equal(communeParam("97", known), 97);
  assert.equal(communeParam("", known), null);
  assert.equal(communeParam(undefined, known), undefined);
  assert.equal(communeParam("9999", known), undefined);
  assert.equal(communeParam("bouake", known), undefined);
  assert.equal(communeParam("97abc", known), undefined);
  assert.equal(communeParam("1e2", known), undefined);
});

test("a town with a list gets its own title, description and canonical address", () => {
  const m = pharmacyMeta({ id: 97, name: "Bouaké" }, 12, true);
  assert.equal(m.title, "Pharmacies de garde à Bouaké");
  assert.equal(m.canonical, `${PHARMACIES_PATH}?commune=97`);
  assert.ok(m.index);
  assert.match(m.description, /^12 pharmacies de garde à Bouaké cette semaine/);
  assert.ok(m.description.length <= 158, `${m.description.length} chars`);
  assert.match(pharmacyMeta({ id: 97, name: "Bouaké" }, 1, true).description, /^1 pharmacie de garde à/);
  assert.equal(pharmacyMeta({ id: 97, name: "Bouaké" }, 3, false).title, "On-duty pharmacies in Bouaké");
});

test("a town without a list this week is noindex and points to the national page", () => {
  const m = pharmacyMeta({ id: 10, name: "Daoukro" }, 0, true);
  assert.equal(m.index, false);
  assert.equal(m.canonical, PHARMACIES_PATH);
  assert.doesNotMatch(m.title, /Daoukro/);
});

test("the national page stays indexable with its own description", () => {
  const m = pharmacyMeta(null, 0, true);
  assert.ok(m.index);
  assert.equal(m.canonical, PHARMACIES_PATH);
  assert.ok(m.description.length <= 160);
});

test("page and sitemap use the shared helpers", () => {
  const page = readFileSync(new URL("../app/(app)/ma-commune/pharmacies/page.tsx", import.meta.url), "utf8");
  assert.match(page, /pharmacyMeta\(/);
  assert.match(page, /communeParam\(/);
  const sitemap = readFileSync(new URL("../app/sitemap.ts", import.meta.url), "utf8");
  assert.match(sitemap, /PHARMACIES_PATH\}\?commune=/);
});
