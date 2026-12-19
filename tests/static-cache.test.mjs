// Files in public/ get no content hash, and Vercel serves them with "max-age=0": without a rule
// in next.config.js every visit re-asks the server for each one. Every folder of public/ must have
// a cache rule, pages that share a name with a folder (/bibliotheque) must stay fresh, and only
// versioned addresses may be kept for good.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const config = require("../next.config.js");
const { pathToRegexp } = require("next/dist/compiled/path-to-regexp");

const rules = (await config.headers()).map((r) => ({ ...r, re: pathToRegexp(r.source) }));
const cacheOf = (path) => {
  let value = null;
  // Like Next: every matching rule applies in order, the last one sets the header.
  for (const r of rules) if (r.re.test(path)) for (const h of r.headers) if (h.key.toLowerCase() === "cache-control") value = h.value;
  return value;
};

test("every folder of public/ has a cache rule", () => {
  const missing = [];
  for (const name of readdirSync("public")) {
    // .well-known (app links for iPhone and Android) is read by Apple and Google: kept fresh on purpose.
    if (name === ".well-known" || !statSync(`public/${name}`).isDirectory()) continue;
    const sample = name === "mediapipe" ? "/mediapipe/1.3.0/wasm/vision_wasm_internal.wasm" : `/${name}/${name === "bibliotheque" ? "constitution.pdf" : "x.webp"}`;
    if (!cacheOf(sample)) missing.push(sample);
  }
  assert.deepEqual(missing, []);
});

test("pages under the same names stay fresh", () => {
  for (const page of ["/bibliotheque", "/bibliotheque/constitution", "/bibliotheque/abc-123", "/explorer", "/"]) {
    assert.equal(cacheOf(page), null, page);
  }
});

test("only versioned effects files are kept for good", () => {
  assert.match(cacheOf("/mediapipe/1.3.0/face_landmarker.task"), /immutable/);
  assert.equal(cacheOf("/mediapipe/face_landmarker.task"), null);
  const forever = rules.filter((r) => r.headers.some((h) => /immutable/.test(h.value))).map((r) => r.source);
  assert.deepEqual(forever, ["/mediapipe/:version(\\d+\\.\\d+\\.\\d+)/:path*"]);
  // The version in the address is the one the app loads (lib/call-effects.ts BASE).
  const v = readFileSync("lib/call-effects.ts", "utf8").match(/MP_VERSION = "([\d.]+)"/)[1];
  assert.match(cacheOf(`/mediapipe/${v}/wasm/vision_wasm_internal.js`), /immutable/);
  // The models are pinned files (".../1/"), so the same address always holds the same bytes.
  const script = readFileSync("scripts/mediapipe.mjs", "utf8");
  for (const url of script.match(/https:\/\/storage\.googleapis\.com\/\S+?\.(task|tflite)/g)) assert.match(url, /\/\d+\/[^/]+$/, url);
});

test("the service worker and app-link files are never kept", () => {
  assert.match(cacheOf("/sw.js"), /no-store/);
  assert.equal(cacheOf("/.well-known/apple-app-site-association"), null);
  assert.equal(cacheOf("/.well-known/assetlinks.json"), null);
});
