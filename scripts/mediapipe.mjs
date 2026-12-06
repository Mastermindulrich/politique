// Puts the on-device vision engine used by call effects (Google MediaPipe, Apache-2.0) in
// public/mediapipe/<version>/ at build time, so it is served from our own domain and never committed:
// - the WebAssembly runtime, copied from node_modules/@mediapipe/tasks-vision
// - two small models (selfie segmentation for backgrounds, face landmarks for face effects),
//   downloaded once from Google's model store (pinned versions).
// The folder name carries the package version, so the service worker can cache it forever.
// A failed download does not fail the build: the effects that need that model just stay off.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "node_modules/@mediapipe/tasks-vision/package.json"), "utf8"));
const pinned = readFileSync(join(root, "lib/call-effects.ts"), "utf8").match(/MP_VERSION = "([^"]+)"/)?.[1];
if (pinned !== pkg.version) throw new Error(`lib/call-effects.ts MP_VERSION is ${pinned} but @mediapipe/tasks-vision is ${pkg.version}: update it`);
const out = join(root, "public/mediapipe", pkg.version);
mkdirSync(join(out, "wasm"), { recursive: true });
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) {
  copyFileSync(join(root, "node_modules/@mediapipe/tasks-vision/wasm", f), join(out, "wasm", f));
}
const models = {
  "selfie_segmenter.tflite": "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite",
  "face_landmarker.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
};
for (const [name, url] of Object.entries(models)) {
  const file = join(out, name);
  if (existsSync(file) && statSync(file).size > 100_000) continue;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    console.warn(`mediapipe: could not download ${name} (${e.message}); that call effect stays off`);
  }
}
console.log(`mediapipe ${pkg.version} ready in public/mediapipe`);
