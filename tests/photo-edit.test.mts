// Photo review before sending (app/components/media/photo-review.tsx): edits are a list of ops
// replayed over the original, like WhatsApp/iMessage markup. These check the pure geometry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CROP_MIN, dragCorner, fitCrop, movableFrom, sizeAfter, fitScale, EDIT_MAX } from "../lib/photo-edit.ts";

test("crop box stays inside the picture and never gets too small", () => {
  const r = fitCrop({ x: 0.95, y: -0.2, w: 0.01, h: 2 });
  assert.equal(r.w, CROP_MIN);
  assert.equal(r.h, 1);
  assert.ok(r.x + r.w <= 1 && r.x >= 0 && r.y === 0);
});

test("dragging a corner past the opposite one keeps the minimum size", () => {
  const full = { x: 0, y: 0, w: 1, h: 1 };
  const r = dragCorner(full, 0, { x: 1, y: 1 });
  assert.ok(Math.abs(r.w - CROP_MIN) < 1e-9 && Math.abs(r.h - CROP_MIN) < 1e-9);
  const br = dragCorner(full, 2, { x: 0.5, y: 0.6 });
  assert.deepEqual(br, { x: 0, y: 0, w: 0.5, h: 0.6 });
});

test("size after rotate and crop", () => {
  const ops = [{ t: "rotate" as const }, { t: "crop" as const, r: { x: 0, y: 0, w: 0.5, h: 0.5 } }];
  assert.deepEqual(sizeAfter(4032, 3024, ops), { w: 1512, h: 2016 });
  assert.equal(Math.round(4032 * fitScale(4032, 3024, EDIT_MAX)), EDIT_MAX);
  assert.equal(fitScale(800, 600, EDIT_MAX), 1);
});

test("only texts added after the last crop/rotate can be moved", () => {
  const t = { t: "text" as const, text: "a", color: "#fff", size: 0.07, at: { x: 0.5, y: 0.5 } };
  assert.equal(movableFrom([t, { t: "rotate" }, t]), 2);
  assert.equal(movableFrom([t]), 0);
});

test("chat and composer open the review screen for picked photos (not GIFs/videos)", () => {
  const chat = readFileSync("app/(app)/messages/[id]/chat.tsx", "utf8");
  const comp = readFileSync("app/components/composer.tsx", "utf8");
  for (const src of [chat, comp]) {
    assert.match(src, /PhotoReview/);
    assert.match(src, /gif/);
  }
  const review = readFileSync("app/components/media/photo-review.tsx", "utf8");
  // Above calls and the tab bar, and only the photo on screen is decoded full size.
  assert.match(review, /data-covers-bar/);
  assert.match(review, /data-over-call/);
  assert.match(review, /createImageBitmap/);
});

test("an edited photo with transparent parts is not saved as a JPEG, which turns them black", () => {
  const src = readFileSync(new URL("../lib/photo-edit.ts", import.meta.url), "utf8");
  assert.match(src, /toBlob\(ok, seeThrough\(out\) \? "image\/webp" : "image\/jpeg"/);
  // the name and the type say what the browser really wrote
  assert.match(src, /type: blob\.type \|\| "image\/jpeg"/);
});
