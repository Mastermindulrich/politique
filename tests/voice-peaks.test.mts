import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { bars, isFlat, loudness } from "../lib/voice-peaks.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("a voice draws tall and short bars, a sleeping meter is recognised as flat", () => {
  const rate = 8000;
  // Two seconds: a loud half, a quiet half.
  const pcm = Float32Array.from({ length: rate * 2 }, (_, i) => Math.sin(i / 5) * (i < rate ? 0.4 : 0.05));
  const b = bars(loudness(pcm, rate));
  assert.equal(b.length, 48);
  assert.ok(b[5] > 90 && b[40] < 20, b.join());
  assert.ok(b.every((v) => Number.isInteger(v) && v >= 8 && v <= 100));
  assert.equal(isFlat(b), false);
  assert.equal(isFlat(bars([])), true);
  assert.equal(isFlat(bars([0, 0, 0, 0])), true);
  assert.equal(isFlat(undefined), true);
});

test("the bars sent with a voice note come from its sound, whoever recorded it", () => {
  const chat = read("app/(app)/messages/[id]/chat.tsx");
  // Measured from the recording while it uploads, and what is sent is that measure.
  assert.match(chat, /peaks: measurePeaks\(note\.blob\) \}\);/);
  assert.match(chat, /peaks: \(await v\.peaks\) \?\? v\.note\.peaks/);
  // A note already sent flat is measured when it is shown.
  assert.match(read("app/(app)/messages/[id]/attachments.tsx"), /if \(!flat \|\| !url\) return;[\s\S]*?repairPeaks\(a\.path, url\)/);
});

test("the live meter is born inside the tap and woken when the phone puts it to sleep", () => {
  const v = read("lib/voice-recorder.ts");
  const start = v.slice(v.indexOf("const start = useCallback"));
  assert.ok(start.indexOf("ctx.current = newContext()") < start.indexOf("await "), "before anything is awaited");
  assert.match(v, /if \(ac\.state !== "running" && \+\+ticks % 6 === 0\) wake\(\);/);
  assert.match(v, /if \(ac\.state === "running"\) samples\.current\.push\(rms\);/);
});
