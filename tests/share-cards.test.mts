// node --experimental-strip-types --import ./tests/alias-loader.mjs --test tests/share-cards.test.mts
// The pages people pass around in WhatsApp groups (a procedure, the week's on-duty pharmacies,
// an official, a post, a profile) each draw their own link preview instead of the site's card.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const { weekSpan } = await import("../lib/og-text.ts");

test("week label in one month and across two", () => {
  assert.equal(weekSpan("2026-12-19", "2026-12-25"), "du 19 au 25 décembre");
  assert.equal(weekSpan("2026-12-26", "2027-01-01"), "du 26 décembre au 1er janvier");
});

const OWN_CARD = ["demarches/[id]", "ma-commune/pharmacies", "elus/[id]", "p/[id]", "u/[handle]"];

test("shared pages have their own share card", () => {
  for (const dir of OWN_CARD) {
    const f = `app/(app)/${dir}/opengraph-image.tsx`;
    assert.ok(existsSync(f), `${f} is missing`);
    const src = readFileSync(f, "utf8");
    assert.match(src, /export const size = ogSize/, `${f}: 1200x630, the size WhatsApp, X and Facebook expect`);
    assert.match(src, /export const alt = /, `${f}: alt text`);
  }
});

test("the pharmacies card reads the list in force through the shared rule", () => {
  const src = readFileSync("app/(app)/ma-commune/pharmacies/opengraph-image.tsx", "utf8");
  assert.match(src, /pharmaciesNow\(/);
  assert.doesNotMatch(src, /from\("pharmacies_garde"\)/);
  assert.match(src, /export const revalidate = \d+/, "a cached card must still follow the weekly change");
});
