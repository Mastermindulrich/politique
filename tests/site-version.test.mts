// A tab left open across a deploy: links load pages whole once the site was updated.
// Run: node --experimental-strip-types --import ./tests/alias-loader.mjs --test tests/site-version.test.mts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AWAY_MS, EVERY_MS, isNewer, pageChanged, shouldAsk, wantsFullLoad } from "../lib/site-version.ts";

test("only two known, different builds count as an update", () => {
  assert.equal(isNewer("dpl_a", "dpl_b"), true);
  assert.equal(isNewer("dpl_a", "dpl_a"), false);
  assert.equal(isNewer("", "dpl_b"), false);
  assert.equal(isNewer("dpl_a", ""), false);
  assert.equal(isNewer("dpl_a", undefined), false);
  assert.equal(isNewer("dpl_a", 42), false);
});

test("asks after a real absence or every half hour, not on quick app switches", () => {
  assert.equal(shouldAsk(30_000, 60_000), false);
  assert.equal(shouldAsk(AWAY_MS, 0), true);
  assert.equal(shouldAsk(0, EVERY_MS), true);
});

test("full loads only for pages of this site opened here", () => {
  const here = "https://www.politique-ci.com/accueil";
  assert.equal(wantsFullLoad("/explorer", here), true);
  assert.equal(wantsFullLoad("https://www.politique-ci.com/p/1?x=1", here), true);
  assert.equal(wantsFullLoad("https://example.com/", here), false);
  assert.equal(wantsFullLoad("/api/version", here), false);
  assert.equal(wantsFullLoad("/docs/loi.pdf", here), false);
  assert.equal(wantsFullLoad("#top", here), false);
  assert.equal(wantsFullLoad("/explorer", here, { target: "_blank" }), false);
  assert.equal(wantsFullLoad("/explorer", here, { modifier: true }), false);
  assert.equal(wantsFullLoad("/explorer", here, { download: true }), false);
  assert.equal(wantsFullLoad("mailto:a@b.ci", here), false);
});

test("closing a sheet or a settings screen is not a change of page", () => {
  const b = "https://www.politique-ci.com";
  assert.equal(pageChanged(`${b}/accueil`, `${b}/accueil`), false);
  assert.equal(pageChanged(`${b}/parametres#compte`, `${b}/parametres`), false);
  assert.equal(pageChanged(`${b}/explorer?q=a`, `${b}/explorer?q=a#x`), false);
  assert.equal(pageChanged(`${b}/explorer?q=a`, `${b}/explorer?q=b`), true);
  assert.equal(pageChanged(`${b}/p/1`, `${b}/accueil`), true);
});

test("the watcher is mounted once in the root layout and the build id is set at build", () => {
  assert.match(readFileSync("app/layout.tsx", "utf8"), /<VersionWatch \/>/);
  assert.match(readFileSync("next.config.js", "utf8"), /NEXT_PUBLIC_BUILD_ID: process\.env\.VERCEL_DEPLOYMENT_ID/);
  assert.match(readFileSync("lib/safe-transition.ts", "utf8"), /f === "updated"\) markStale\(\)/);
});
