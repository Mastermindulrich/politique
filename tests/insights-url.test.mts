// Vercel's visitor and speed statistics get the page path only; the privacy page says so in both languages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { insightsUrl } from "../lib/insights-url.ts";

const O = "https://www.politique-ci.com";

test("searches, codes and private ids never leave the phone", () => {
  assert.equal(insightsUrl(`${O}/explorer?q=secret#x`), `${O}/explorer`);
  assert.equal(insightsUrl(`${O}/messages/3f2a-11`), `${O}/messages/[id]`);
  assert.equal(insightsUrl(`${O}/messages/3f2a-11/infos?a=1`), `${O}/messages/[id]/infos`);
  assert.equal(insightsUrl(`${O}/listes/abc`), `${O}/listes/[id]`);
  assert.equal(insightsUrl("not an address"), null);
});

test("other pages keep their own path", () => {
  for (const p of ["/", "/messages", "/messages/nouveau", "/listes/nouvelle", "/demarches/passeport"]) assert.equal(insightsUrl(O + p), O + p);
});

test("both scripts use the filter, and the privacy page names Vercel's measurement in French and English", () => {
  const c = readFileSync("app/components/shell/vercel-insights.tsx", "utf8");
  assert.match(c, /<Analytics beforeSend=\{pathOnly\}/);
  assert.match(c, /<SpeedInsights beforeSend=\{pathOnly\}/);
  const legal = readFileSync("app/(legal)/docs-data.ts", "utf8");
  assert.match(legal, /Vercel, notre hébergeur, compte aussi les visites/);
  assert.match(legal, /Vercel, our host, also counts visits/);
});
