// Commune photos are shown from our own light copies (app/photo), never straight from the photo
// sites: those are slow from Côte d'Ivoire and refuse a network that asks for many at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { photoKey, photoSrc, photoUrl, SCREEN_WIDTHS, showcases } from "../lib/communes.ts";

const photos = showcases.flatMap((s) => s.photos);

test("each photo has its own short name", () => {
  const byKey = new Map<string, string>();
  for (const p of photos) {
    const file = p.thumb.split("?")[0]!;
    const other = byKey.get(photoKey(p));
    assert.ok(!other || other === file, `${file} and ${other} share a name`);
    byKey.set(photoKey(p), file);
    assert.match(photoSrc(p, 640), /^\/photo\/[a-z0-9]{2,20}-640\.webp$/);
  }
  assert.ok(byKey.size > 500);
});

test("sources are asked only at widths Wikimedia serves", () => {
  for (const w of Object.values(SCREEN_WIDTHS)) {
    assert.ok([20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840].includes(w));
    for (const p of photos) assert.match(photoUrl(p, w), /^https:\/\/(thumb|upload)\.wikimedia\.org\/|^https:\/\/api\.openverse\.org\/|^https:\/\/live\.staticflickr\.com\//);
  }
});

test("no screen shows a photo straight from the photo sites", () => {
  for (const f of readdirSync("app", { recursive: true }).map(String).filter((f) => f.endsWith(".tsx"))) {
    assert.doesNotMatch(readFileSync(`app/${f}`, "utf8"), /src=\{photoUrl\(/, `${f}: use photoSrc()`);
  }
});

test("the photos seen first are asked for first", () => {
  const src = readFileSync("app/(app)/decouvertes/browser.tsx", "utf8");
  assert.match(src, /fetchPriority=\{first \? "high" : "low"\}/);
  assert.match(src, /first=\{i < 2\}/);
});
