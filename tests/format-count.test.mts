import { test } from "node:test";
import assert from "node:assert/strict";
import { formatCount } from "../lib/i18n.ts";

test("counters are short, in each language's own writing, and never rounded up", () => {
  const nb = "\u00a0";
  assert.equal(formatCount(999), "999");
  assert.equal(formatCount(1000), `1${nb}k`);
  assert.equal(formatCount(2345), `2,3${nb}k`);
  assert.equal(formatCount(2345, "en"), "2.3K");
  assert.equal(formatCount(9999, "en"), "9.9K");
  assert.equal(formatCount(999_950), `999${nb}k`);
  assert.equal(formatCount(1_250_000, "en"), "1.2M");
  assert.equal(formatCount(12_500_000), `12${nb}M`);
});
