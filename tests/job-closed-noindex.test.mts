// A closed or past-deadline offer leaves Google (noindex) and the sitemap; only offers that
// still take applications are offered to search engines, like the big job boards do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { offerOpen } from "../lib/everyday.ts";

test("offerOpen: open status and deadline not passed", () => {
  const now = new Date("2026-12-19T20:00:00Z");
  assert.equal(offerOpen({ status: "open", deadline: null }, now), true);
  assert.equal(offerOpen({ status: "open", deadline: "2026-12-19" }, now), true);
  assert.equal(offerOpen({ status: "open", deadline: "2026-12-18" }, now), false);
  assert.equal(offerOpen({ status: "closed", deadline: "2027-01-10" }, now), false);
});

test("the offer page marks closed offers noindex and the sitemap lists only open ones", () => {
  const page = readFileSync(new URL("../app/(app)/demarches/emplois/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /offerOpen\(o\) \? \{\} : \{ robots: \{ index: false/);
  const sitemap = readFileSync(new URL("../app/sitemap.ts", import.meta.url), "utf8");
  assert.match(sitemap, /from\("opportunities"\)[^\n]*\.eq\("status", "open"\)\.eq\("is_hidden", false\)/);
});
