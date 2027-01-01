// The apps draw the video effects of calls and lives themselves (VideoEffects.java,
// EffectsRenderer.swift), from what the page picks (lib/native-effects.ts). The website's drawings and
// shader are the reference: these tests fail when one side changes without the others.
//
// The face drawings are compared by a checksum of every stroke, in mobile/ios/checks/effects/drawings.json:
//   web here, Android in FaceArtTest.java, iPhone in mobile/ios/checks/effects/main.swift.
// After changing a drawing everywhere: UPDATE_DRAWINGS=1 bash -c 'node --import ./tests/alias-loader.mjs --experimental-strip-types --test tests/native-effects.test.mts'
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

// call-effects.ts uses constructor shorthands that Node cannot strip by itself.
const source = ts.transpileModule(readFileSync("lib/call-effects.ts", "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const fx: typeof import("../lib/call-effects.ts") = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const { drawFace, FACES, FILTERS, nativeLook, NO_EFFECTS, Particles } = fx;

const ios = (f: string) => readFileSync(`mobile/ios/App/App/${f}`, "utf8");
const android = (f: string) => readFileSync(`mobile/android/app/src/main/java/com/politiqueci/app/${f}`, "utf8");
const DRAWINGS = "mobile/ios/checks/effects/drawings.json";
const MESH = [234, 454, 33, 133, 263, 159, 145, 386, 374, 10, 4, 13, 14, 0, 50, 205, 280, 425, 152];

/** Every number a drawing sends to the canvas, in order, in one sum. */
class Sum {
  n = 0;
  total = 0;
  add(...v: number[]) {
    for (const x of v) this.total += x * ((this.n++ % 101) + 1);
  }
}

function argb(c: string): number {
  if (c[0] === "#") {
    const a = c.length === 9 ? parseInt(c.slice(7), 16) : 255;
    return a * 0x1000000 + parseInt(c.slice(1, 7), 16);
  }
  const [r, g, b, a = 1] = c.match(/[\d.]+/g)!.map(Number);
  return Math.round(a * 255) * 0x1000000 + r * 65536 + g * 256 + b;
}

/** A canvas that only counts. */
function recorder(sum: Sum) {
  type Paint = string | { at: number[]; stops: [number, string][] };
  const now = { fillStyle: "#000000" as Paint, strokeStyle: "#000000", lineWidth: 1, globalAlpha: 1, globalCompositeOperation: "source-over" };
  const kept: (typeof now)[] = [];
  const paint = () => {
    const f = now.fillStyle;
    if (typeof f === "string") sum.add(argb(f) / 1e6);
    else {
      sum.add(...f.at);
      for (const [at, c] of f.stops) sum.add(at, argb(c) / 1e6);
    }
    sum.add(now.globalAlpha, now.globalCompositeOperation === "lighter" ? 1 : 0);
  };
  const gradient = (...at: number[]) => {
    const g = { at, stops: [] as [number, string][], addColorStop: (o: number, c: string) => void g.stops.push([o, c]) };
    return g;
  };
  const shapes: Record<string, number> = { translate: 2, rotate: 1, scale: 2, moveTo: 2, lineTo: 2, quadraticCurveTo: 4, bezierCurveTo: 6, arc: 3, ellipse: 5, roundRect: 5 };
  return new Proxy(now, {
    set: (t, k, v) => Reflect.set(t, k, v),
    get(t, k: string) {
      if (k in t) return Reflect.get(t, k);
      if (k in shapes) return (...a: number[]) => sum.add(...a.slice(0, shapes[k]));
      if (k === "save") return () => void kept.push({ ...now });
      if (k === "restore") return () => Object.assign(now, kept.pop());
      if (k === "createLinearGradient") return gradient;
      if (k === "createRadialGradient") return (...a: number[]) => gradient(a[3], a[4], a[5]);
      if (k === "fill") return paint;
      if (k === "fillRect") return (...a: number[]) => (sum.add(...a), paint());
      if (k === "stroke") return () => sum.add(argb(now.strokeStyle) / 1e6, now.lineWidth);
      return () => {};
    },
  }) as unknown as CanvasRenderingContext2D;
}

test("the face drawings are the ones the apps were checked against", () => {
  const { points } = JSON.parse(readFileSync("mobile/ios/checks/effects/website.json", "utf8")) as { points: number[] };
  const face: { x: number; y: number }[] = [];
  MESH.forEach((m, i) => (face[m] = { x: points[2 * i], y: points[2 * i + 1] }));
  const random = Math.random;
  const got: Record<string, [number, number]> = {};
  try {
    for (const id of FACES.filter((f) => f !== "none")) {
      let seed = 1;
      Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const sum = new Sum();
      const c = recorder(sum);
      const parts = new Particles();
      for (let i = 0; i < 4; i++) {
        const t = 10 + i / 30;
        drawFace(c, id, face as Parameters<typeof drawFace>[2], t, { jaw: 0.5, smile: 0.8, brows: 0.6 }, parts);
        parts.step(c, t * 1000);
      }
      got[id] = [sum.n, +sum.total.toFixed(3)];
    }
  } finally {
    Math.random = random;
  }
  if (process.env.UPDATE_DRAWINGS) writeFileSync(DRAWINGS, JSON.stringify(got, null, 1) + "\n");
  const want = JSON.parse(readFileSync(DRAWINGS, "utf8")) as Record<string, [number, number]>;
  assert.deepEqual(Object.keys(got), Object.keys(want));
  for (const id in want) {
    assert.equal(got[id][0], want[id][0], `${id}: number of values`);
    assert.ok(Math.abs(got[id][1] - want[id][1]) < 0.05, `${id}: ${got[id][1]} instead of ${want[id][1]}`);
  }
});

test("the three shaders hold the same numbers", () => {
  const between = (s: string, a: string, b: string) => {
    const i = s.indexOf(a);
    assert.ok(i >= 0, a);
    return s.slice(i, s.indexOf(b, i));
  };
  const numbers = (s: string) => {
    const code = s.replace(/\/\/.*$/gm, "");
    // Decimals written as the shaders do (.35, 43758.5453): the constants of the looks. (.5 and 1.5 also tell modes apart.)
    return [...new Set((code.match(/(?<![\w.])\d*\.\d+/g) ?? []).map(Number))].filter((n) => n !== 0.5 && n !== 1.5).sort((a, b) => a - b);
  };
  const web = numbers(between(readFileSync("lib/call-effects.ts", "utf8"), "vec3 blurS", "`"));
  assert.ok(web.length > 30, "the website's shader was found");
  assert.deepEqual(numbers(between(android("EffectsShader.java"), "vec3 blurS", "private EffectsShader")), web, "Android");
  assert.deepEqual(numbers(between(ios("EffectsRenderer.swift"), "float3 blurS", '"""')), web, "iPhone");
});

test("the page sends what the apps read", () => {
  const look = nativeLook({ ...NO_EFFECTS, filter: "cartoon", bg: "blur", face: "crown", touch: true, lowLight: true });
  for (const key of ["matrix", "style", "touch", "low", "blur", "imageKey", "face"]) {
    assert.ok(key in look, key);
    assert.match(android("VideoEffects.java"), new RegExp(`"${key}"`));
    assert.match(ios("EffectsRenderer.swift"), new RegExp(`o\\["${key}"\\]`));
  }
  for (const f of FILTERS) assert.equal(nativeLook({ ...NO_EFFECTS, filter: f }).matrix.length, 12);
  for (const f of FACES) {
    if (f === "none") continue;
    assert.ok(android("FaceArt.java").includes(`"${f}"`), `Android draws ${f}`);
    assert.ok(ios("FaceArt.swift").includes(`"${f}"`), `iPhone draws ${f}`);
  }
});

test("every camera of the apps goes through the effects, and the end of a call drops them", () => {
  for (const f of ["NativeCallEngine", "NativeLive"]) {
    assert.match(android(`${f}.java`), /setVideoProcessor\(VideoEffects\.get\(ctx\)\.processor\(\)\)/);
    assert.match(android(`${f}.java`), /VideoEffects\.get\(ctx\)\.clear\(\)/);
    // Camera, then the watch that brings it back (CameraWatch), then the effects.
    assert.match(ios(`${f}.swift`), /camWatch\.next = through\s+capturer = RTCCameraVideoCapturer\(delegate: camWatch\)/);
    assert.match(ios(`${f}.swift`), /VideoEffects\.shared\.clear\(\)/);
    // The camera holds its delegate weakly: without this the picture would stop at once.
    assert.match(ios(`${f}.swift`), /effects = through/);
  }
  assert.match(android("PolitiqueRTCPlugin.java"), /"effects", 1/);
  assert.match(ios("PolitiqueRTCPlugin.swift"), /"effects": 1/);
});

test("a chosen background never gives way to the room", () => {
  // No outline of the person yet, or it failed: the image is dropped, not sent as it is.
  assert.match(android("VideoEffects.java"), /if \(mask == null \|\| \(k\.background == 2 && !loadBackground\(k\)\)\) throw/);
  assert.match(ios("EffectsRenderer.swift"), /if wantsMask && mask == nil \{ throw Failure\.noMask \}/);
  assert.match(ios("VideoEffects.swift"), /if k\.background == \.none \{ send\(frame\) \}/);
});
