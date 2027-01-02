import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FreezeWatch, FROZEN_AFTER, NUDGES, planRing } from "../lib/call-watch.ts";

/** Feeds a beat every 2 s and lists when the picture was asked for. */
function run(beats: { fps: number | null; frames?: number; kbps?: number; expect?: boolean; width?: number | null; gap?: number }[]) {
  const w = new FreezeWatch();
  let at = 1_000_000;
  let bytes = 0;
  return beats.map((b) => {
    const step = b.gap ?? 2000;
    at += step;
    bytes += ((b.kbps ?? 30) * step) / 8;
    return { at, ...w.beat({ at, expect: b.expect ?? true, fps: b.fps, frames: b.frames, inBytes: bytes, width: b.width === undefined ? 720 : b.width }) };
  });
}
const many = <T,>(n: number, x: T) => Array.from({ length: n }, () => x);

test("a moving picture is never asked for again", () => {
  assert.ok(run(many(60, { fps: 28, kbps: 1500 })).every((r) => !r.frozen && r.nudge === 0));
  // A phone that does not report its frame rate, but receives a picture's worth of data.
  assert.ok(run(many(60, { fps: null, kbps: 900 })).every((r) => !r.frozen && r.nudge === 0));
});

test("a stopped picture is asked for quickly, then again, a limited number of times", () => {
  const r = run([...many(5, { fps: 30, kbps: 1500 }), ...many(60, { fps: null })]);
  const stop = r[4].at;
  const asked = r.filter((x) => x.nudge);
  assert.deepEqual(asked.map((x) => x.nudge), NUDGES.map((_, i) => i + 1));
  assert.ok(asked[0].at - stop <= NUDGES[0] + 2000);
  assert.ok(r.find((x) => x.frozen)!.at - stop <= FROZEN_AFTER + 2000);
  assert.ok(r.at(-1)!.frozen);
});

test("a decoder that gave up while data keeps arriving is noticed", () => {
  // WebRTC leaves `fps` out at zero; only the count of decoded pictures tells this from a phone that reports no rate.
  const r = run([...Array.from({ length: 5 }, (_, i) => ({ fps: 30, frames: 60 * (i + 1), kbps: 1500 })), ...many(8, { fps: null, frames: 300, kbps: 1500 })]);
  assert.equal(r.find((x) => x.nudge)?.nudge, 1);
  assert.ok(r.at(-1)!.frozen);
  // A new connection counts from zero again: that is a picture too.
  assert.equal(run([...many(2, { fps: 30, frames: 900 }), { fps: null, frames: 12 }])[2].frozen, false);
});

test("never a first picture: asked for too", () => {
  assert.ok(run(many(6, { fps: null, width: null, kbps: 400 })).some((r) => r.nudge === 1));
});

test("a picture that comes back clears everything, and the next stop starts over", () => {
  const r = run([...many(3, { fps: 30, kbps: 1500 }), ...many(5, { fps: 0 }), { fps: 24, kbps: 900 }, ...many(4, { fps: 0 })]);
  assert.equal(r[8].frozen, false);
  assert.equal(r.slice(9).find((x) => x.nudge)?.nudge, 1);
});

test("camera off, app left, page asleep: no alarm", () => {
  assert.ok(run(many(30, { fps: null, expect: false })).every((r) => !r.frozen && !r.nudge));
  assert.ok(run(many(10, { fps: 0, gap: 20_000 })).every((r) => !r.frozen && !r.nudge));
});

const base = { phase: "idle", peerId: "b", reconnecting: false, group: false, viewerId: "a", fromId: "b", rings: 1 };
test("calling back right after a call rings", () => {
  assert.equal(planRing(base), "ring");
  assert.equal(planRing({ ...base, phase: "ended" }), "ring");
});
test("someone else calling during a call hears busy, every time they ring", () => {
  for (const rings of [1, 2, 5]) assert.equal(planRing({ ...base, phase: "active", fromId: "c", rings }), "busy");
});
test("the same person calling again during the call", () => {
  assert.equal(planRing({ ...base, phase: "active" }), "wait");
  assert.equal(planRing({ ...base, phase: "active", reconnecting: true }), "replace");
  assert.equal(planRing({ ...base, phase: "incoming" }), "wait");
  assert.equal(planRing({ ...base, phase: "incoming", rings: 2 }), "replace");
});
test("two people calling each other keep one call, the same on both phones", () => {
  const a = planRing({ ...base, phase: "outgoing", viewerId: "a", fromId: "b", peerId: "b" });
  const b = planRing({ ...base, phase: "outgoing", viewerId: "b", fromId: "a", peerId: "a" });
  assert.deepEqual([a, b].sort(), ["ignore", "yield"]);
});

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
test("the place of the pictures is said again even when nothing moves", () => {
  assert.match(src("app/components/call/native-slots.ts"), /key !== last \|\| now - sentAt >= /);
});
test("a ring that could not be taken is not marked as seen", () => {
  const p = src("app/components/call/call-provider.tsx");
  assert.match(p, /if \(plan !== "busy"\) seen\.current\.add/);
  assert.match(p, /answerIce\(call\.conversationId, call\.id\)/);
  assert.match(p, /"connect-timeout"\), CONNECT_TIMEOUT/);
});
