// The official prices page says the month and its prices in search results and link previews
// ("Prix du carburant et du gaz, décembre 2026"), and is listed in the sitemap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { noticeMonth, noticeOver, priceMeta, PRICES_PATH } from "@/lib/price-meta";

const dec = [
  { product: "super", price_fcfa: 905, valid_from: "2026-12-01" },
  { product: "gasoil", price_fcfa: 725, valid_from: "2026-12-01" },
  { product: "petrole", price_fcfa: 780, valid_from: "2026-12-01" },
  { product: "butane_6", price_fcfa: 2000, valid_from: "2026-12-01" },
  { product: "butane_12", price_fcfa: 5200, valid_from: "2026-12-01" },
];

test("title and snippet carry the month and this month's prices", () => {
  const m = priceMeta(dec, true);
  assert.equal(m.title, "Prix du carburant et du gaz, décembre 2026");
  assert.match(m.description, /^Prix officiels de décembre 2026 en Côte d'Ivoire : super 905 FCFA, gasoil 725 FCFA, pétrole 780 FCFA le litre ; gaz butane 12,5 kg 5 200 FCFA/);
  assert.ok(m.description.length <= 158, `${m.description.length} chars`);
  assert.doesNotMatch(m.description, /[\u202f\u00a0]/);
  const en = priceMeta(dec, false);
  assert.equal(en.title, "Fuel and gas prices, December 2026");
  assert.match(en.description, /petrol 905 FCFA, diesel 725 FCFA, kerosene 780 FCFA a litre; 12\.5 kg butane 5,200 FCFA/);
});

test("a notice that does not start on the 1st does not claim a month", () => {
  const m = priceMeta([{ product: "super", price_fcfa: 900, valid_from: "2026-12-15" }], true);
  assert.equal(m.title, "Prix du carburant et du gaz");
  assert.match(m.description, /^Prix officiels en Côte d'Ivoire : super 900 FCFA le litre\./);
});

test("no notice yet: a plain title and description", () => {
  const m = priceMeta([], true);
  assert.equal(m.title, "Prix officiels du carburant et du gaz");
  assert.ok(m.description.length > 50 && m.description.length <= 158);
});

test("the page uses it, with its own canonical address, and the sitemap lists it", () => {
  const page = readFileSync("app/(app)/ma-commune/prix/page.tsx", "utf8");
  assert.match(page, /priceMeta\(/);
  assert.match(page, /canonical: PRICES_PATH/);
  assert.equal(PRICES_PATH, "/ma-commune/prix");
  assert.match(readFileSync("app/sitemap.ts", "utf8"), /page\(PRICES_PATH/);
});

test("before the new month's notice is out, the last prices are named by their month, never as today's", () => {
  assert.equal(noticeOver({ valid_to: "2026-12-31" }, "2026-12-31"), false);
  assert.equal(noticeOver({ valid_to: "2026-12-31" }, "2027-01-01"), true);
  assert.equal(noticeOver({ valid_to: null }, "2027-01-01"), false);
  assert.equal(noticeMonth("2026-12-01", true), "décembre 2026");
  assert.match(readFileSync("app/(app)/ma-commune/page.tsx", "utf8"), /noticeOver\(superPrice\)/);
  assert.match(readFileSync("lib/assistant.ts", "utf8"), /noticeOver\(r, today\)/);
});
