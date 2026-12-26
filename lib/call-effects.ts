"use client";

/**
 * Video call effects, all computed on the phone: colour filters, low light, touch-up, background
 * blur or replacement, and face effects (puppy, heart eyes, sunglasses...). Nothing goes to a server
 * and nothing costs anything per use.
 *
 * How it works: the camera track plays in a hidden <video>; each new camera frame is drawn through one
 * WebGL shader (filter, low light, touch-up, background) into a canvas, face effects are painted on
 * top with the 2D canvas API, and the canvas becomes the video track the call sends
 * (canvas.captureStream). With no effect on, the camera track is sent untouched and this file does nothing.
 *
 * Backgrounds and face effects need Google's MediaPipe (Apache-2.0), loaded only the first time one
 * of them is picked, from our own domain (scripts/mediapipe.mjs puts it in public/mediapipe/).
 */

/** Must equal the installed @mediapipe/tasks-vision version: scripts/mediapipe.mjs stops the build otherwise. */
export const MP_VERSION = "1.3.0";

export type FilterId =
  | "none" | "vivid" | "warm" | "cool" | "mono" | "sepia" | "retro" | "drama" | "soft"
  // Drawn by the shader itself (not a colour matrix): see STYLE.
  | "cinema" | "cartoon" | "sketch" | "neon" | "vhs" | "thermal" | "pixel";
export type BgId = "none" | "blurLight" | "blur" | "studio" | "flag" | "night" | "sunset" | "office" | "photo";
export type FaceId =
  | "none" | "puppy" | "hearts" | "shades" | "crown" | "civ" | "tears" | "party" | "moustache" | "blush" | "tongue"
  // Reshape the face (the shader moves the pixels) or answer the face's expressions.
  | "bigEyes" | "bigHead" | "dragon" | "sash";
export type EffectsState = { filter: FilterId; bg: BgId; face: FaceId; touch: boolean; lowLight: boolean };
export type EffectsStatus = "idle" | "loading" | "ready" | "error";

export const NO_EFFECTS: EffectsState = { filter: "none", bg: "none", face: "none", touch: false, lowLight: false };
export const hasEffects = (s: EffectsState) => s.filter !== "none" || s.bg !== "none" || s.face !== "none" || s.touch || s.lowLight;

export const FILTERS: FilterId[] = ["none", "vivid", "warm", "cool", "cinema", "mono", "sepia", "retro", "drama", "soft", "cartoon", "sketch", "neon", "vhs", "thermal", "pixel"];
export const BACKGROUNDS: BgId[] = ["none", "blurLight", "blur", "studio", "flag", "night", "sunset", "office", "photo"];
export const FACES: FaceId[] = ["none", "bigEyes", "bigHead", "dragon", "puppy", "hearts", "sash", "shades", "crown", "civ", "party", "tears", "moustache", "blush", "tongue"];
/** Face effects that answer the face: shown with a hint ("open your mouth", "smile"...). */
export const FACE_TRIGGER: Partial<Record<FaceId, "mouth" | "smile" | "brows">> = { dragon: "mouth", hearts: "smile", party: "brows", puppy: "mouth", tongue: "mouth" };

/**
 * A look lasts for one call (or one live) only: every call starts plain. Earlier versions kept the
 * last look in this key; it is wiped so nobody finds an old background coming back.
 */
const OLD_SAVE_KEY = "pq-call-effects-v1";
export function forgetSavedEffects() {
  try {
    localStorage.removeItem(OLD_SAVE_KEY);
  } catch {
    // private mode: nothing was kept
  }
}

// ---------- colour matrices (row-major 4x5: rgb' = M * rgb + offset) ----------
type M = number[]; // 12 numbers: 3 rows of [r, g, b, offset]
const ID: M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const lum = [0.2126, 0.7152, 0.0722];
function saturate(s: number): M {
  const [r, g, b] = lum.map((x) => x * (1 - s));
  return [r + s, g, b, 0, r, g + s, b, 0, r, g, b + s, 0];
}
const contrast = (c: number, lift = 0): M => [c, 0, 0, (1 - c) / 2 + lift, 0, c, 0, (1 - c) / 2 + lift, 0, 0, c, (1 - c) / 2 + lift];
const scale = (r: number, g: number, b: number, o = [0, 0, 0]): M => [r, 0, 0, o[0], 0, g, 0, o[1], 0, 0, b, o[2]];
function mul(a: M, b: M): M {
  // a after b
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out.push(a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j]);
    out.push(a[i * 4] * b[3] + a[i * 4 + 1] * b[7] + a[i * 4 + 2] * b[11] + a[i * 4 + 3]);
  }
  return out;
}
const MATRICES: Record<FilterId, M> = {
  none: ID,
  vivid: mul(contrast(1.08), saturate(1.4)),
  warm: mul(scale(1.08, 1.01, 0.88, [0.03, 0.01, 0]), saturate(1.1)),
  cool: mul(scale(0.92, 1.0, 1.1, [0, 0.01, 0.03]), saturate(1.05)),
  mono: mul(contrast(1.1), saturate(0)),
  sepia: [0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0],
  retro: mul(scale(1.0, 0.95, 0.82, [0.08, 0.06, 0.06]), mul(contrast(0.85), saturate(0.7))),
  drama: mul(contrast(1.3, -0.02), saturate(0.8)),
  soft: mul(contrast(0.9, 0.04), saturate(0.9)),
  // Film look: warm skin, teal shadows.
  cinema: mul(contrast(1.12, -0.01), mul(scale(1.06, 1.0, 0.94, [0.0, 0.0, 0.035]), saturate(1.08))),
  cartoon: mul(contrast(1.05), saturate(1.35)),
  sketch: ID,
  neon: ID,
  vhs: mul(scale(1.04, 0.98, 1.02, [0.02, 0.0, 0.03]), saturate(1.15)),
  thermal: ID,
  pixel: saturate(1.15),
};
/** Filters the shader draws itself, after the colour matrix: the number tells the shader which. */
const STYLE: Partial<Record<FilterId, number>> = { cartoon: 1, sketch: 2, neon: 3, vhs: 4, thermal: 5, pixel: 6 };
/** Filters the shader draws (outlines, pencil, neon...): shown in their own "Styles" tab. */
export const isStyle = (f: FilterId) => f === "cinema" || f in STYLE;
/** Filters that read the small copy of the picture (outlines, blur): it must be uploaded every frame. */
const needsSmall = (f: FilterId) => f === "cartoon" || f === "sketch" || f === "neon";
/** CSS look-alike of each filter, for the round previews in the picker. */
export const FILTER_CSS: Record<FilterId, string> = {
  none: "none",
  vivid: "saturate(1.4) contrast(1.08)",
  warm: "sepia(.25) saturate(1.2)",
  cool: "hue-rotate(-12deg) saturate(1.05) brightness(1.02)",
  mono: "grayscale(1) contrast(1.1)",
  sepia: "sepia(1)",
  retro: "sepia(.45) contrast(.85) saturate(.8) brightness(1.05)",
  drama: "contrast(1.3) saturate(.8)",
  soft: "contrast(.9) brightness(1.05) saturate(.9)",
  cinema: "contrast(1.12) saturate(1.1) sepia(.12) hue-rotate(-6deg)",
  cartoon: "saturate(1.8) contrast(1.4)",
  sketch: "grayscale(1) contrast(2) brightness(1.25)",
  neon: "invert(1) hue-rotate(160deg) saturate(3)",
  vhs: "saturate(1.4) hue-rotate(-14deg) contrast(1.1)",
  thermal: "invert(1) hue-rotate(200deg) saturate(4)",
  pixel: "saturate(1.4) contrast(1.2)",
};

// ---------- generated backgrounds (no image files) ----------
export const BG_SWATCH: Partial<Record<BgId, string>> = {
  studio: "radial-gradient(circle at 50% 35%, #4a4f57, #16181c 75%)",
  flag: "linear-gradient(90deg, #f77f00 0 33%, #f5f5f0 33% 66%, #009e60 66%)",
  night: "radial-gradient(circle at 30% 30%, #f5b04255 0 6%, transparent 7%), radial-gradient(circle at 70% 55%, #7fd1ff55 0 5%, transparent 6%), linear-gradient(#0b1530, #1d2b5a)",
  sunset: "linear-gradient(#ff9a5a, #f25f5c 45%, #3d2c6e)",
  office: "linear-gradient(135deg, #e9e4da, #c9c2b4)",
};

function paintBackground(id: BgId, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  if (id === "studio") {
    const r = g.createRadialGradient(w / 2, h * 0.35, 10, w / 2, h * 0.35, h * 0.8);
    r.addColorStop(0, "#4a4f57");
    r.addColorStop(1, "#121418");
    g.fillStyle = r;
    g.fillRect(0, 0, w, h);
  } else if (id === "flag") {
    ["#f77f00", "#f5f5f0", "#009e60"].forEach((col, i) => {
      g.fillStyle = col;
      g.fillRect((i * w) / 3, 0, w / 3 + 1, h);
    });
    g.filter = "blur(24px)";
    g.drawImage(c, 0, 0);
    g.filter = "none";
  } else if (id === "night") {
    const l = g.createLinearGradient(0, 0, 0, h);
    l.addColorStop(0, "#0b1530");
    l.addColorStop(1, "#1d2b5a");
    g.fillStyle = l;
    g.fillRect(0, 0, w, h);
    const cols = ["#f5b042", "#7fd1ff", "#ff7aa8", "#ffe08a"];
    for (let i = 0; i < 38; i++) {
      const x = ((i * 97) % 100) / 100 * w;
      const y = ((i * 53) % 100) / 100 * h * 0.85;
      const r = (6 + ((i * 31) % 24)) * (w / 540);
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, cols[i % cols.length] + "aa");
      rg.addColorStop(1, cols[i % cols.length] + "00");
      g.fillStyle = rg;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  } else if (id === "sunset") {
    const l = g.createLinearGradient(0, 0, 0, h);
    l.addColorStop(0, "#ff9a5a");
    l.addColorStop(0.45, "#f25f5c");
    l.addColorStop(1, "#3d2c6e");
    g.fillStyle = l;
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#ffd27a";
    g.beginPath();
    g.arc(w * 0.5, h * 0.52, w * 0.18, 0, Math.PI * 2);
    g.fill();
  } else {
    // office: a calm wall, a shelf line and a plant-green accent
    const l = g.createLinearGradient(0, 0, w, h);
    l.addColorStop(0, "#ece7dd");
    l.addColorStop(1, "#c9c2b4");
    g.fillStyle = l;
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#b6ad9c";
    g.fillRect(0, h * 0.62, w, h * 0.012);
    g.fillStyle = "#6f8f5a";
    g.beginPath();
    g.ellipse(w * 0.82, h * 0.56, w * 0.09, h * 0.07, 0, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

// ---------- the same looks in the apps' own engine ----------
/** Long side of the background sent to the app: it sits behind a person, 960 is plenty. */
const NATIVE_BG = { w: 540, h: 960 };

/**
 * The look as the apps draw it themselves in native calls and lives (EffectsRenderer.swift and
 * VideoEffects.java, plugin PolitiqueRTC). Numbers and pictures, not names, wherever possible: a
 * filter or background added here works in the apps already installed. Only face effects are named.
 */
export type NativeLook = {
  matrix: number[]; style: number; touch: boolean; low: boolean;
  /** Radius of the background blur, 0 for none. */
  blur: number;
  /** Names the background picture ("" for none); the app keeps the last picture it was given. */
  imageKey: string;
  face: FaceId;
};
export function nativeLook(s: EffectsState, photoKey = ""): NativeLook {
  const blur = s.bg === "blurLight" ? 3.5 : s.bg === "blur" ? 7 : 0;
  return {
    matrix: MATRICES[s.filter] ?? ID,
    style: STYLE[s.filter] ?? 0,
    touch: s.touch,
    low: s.lowLight,
    blur,
    imageKey: s.bg === "none" || blur ? "" : s.bg === "photo" ? photoKey : s.bg,
    face: s.face,
  };
}
/** A painted background as a JPEG data address, for the app. */
export const nativeBackground = (id: BgId) => paintBackground(id, NATIVE_BG.w, NATIVE_BG.h).toDataURL("image/jpeg", 0.88);

// ---------- MediaPipe (lazy) ----------
type Vision = typeof import("@mediapipe/tasks-vision");
type Segmenter = import("@mediapipe/tasks-vision").ImageSegmenter;
type FaceMarker = import("@mediapipe/tasks-vision").FaceLandmarker;
const BASE = `/mediapipe/${MP_VERSION}`;
let visionP: Promise<{ vision: Vision; files: Awaited<ReturnType<Vision["FilesetResolver"]["forVisionTasks"]>> }> | null = null;
let segP: Promise<Segmenter> | null = null;
let faceP: Promise<FaceMarker> | null = null;

function vision() {
  visionP ??= import("@mediapipe/tasks-vision").then(async (vision) => ({ vision, files: await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`) }));
  visionP.catch(() => (visionP = null));
  return visionP;
}
async function withGpuFallback<T>(make: (d: "GPU" | "CPU") => Promise<T>): Promise<T> {
  const [first, second]: ("GPU" | "CPU")[] = preferCpu() ? ["CPU", "GPU"] : ["GPU", "CPU"];
  try {
    return await make(first);
  } catch {
    return make(second);
  }
}
function segmenter() {
  segP ??= vision().then(({ vision: v, files }) =>
    withGpuFallback((delegate) =>
      v.ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${BASE}/selfie_segmenter.tflite`, delegate },
        runningMode: "VIDEO",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      }),
    ),
  );
  segP.catch(() => (segP = null));
  return segP;
}
function faceMarker() {
  faceP ??= vision().then(({ vision: v, files }) =>
    withGpuFallback((delegate) =>
      v.FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: `${BASE}/face_landmarker.task`, delegate },
        runningMode: "VIDEO",
        numFaces: 1,
        // Mouth open, smile, eyebrows: what makes the dragon breathe fire and the hearts fly.
        outputFaceBlendshapes: true,
      }),
    ),
  );
  faceP.catch(() => (faceP = null));
  return faceP;
}

// ---------- WebGL ----------
const VS = `#version 300 es
in vec2 p; out vec2 v;
void main(){ v = vec2((p.x+1.)*.5, (1.-p.y)*.5); gl_Position = vec4(p,0.,1.); }`;
// uVid is the full camera frame; uCrop maps the output picture onto it ("cover", centred), so the
// output keeps one fixed size whatever the camera sends. uSmall is the same picture, small (about
// 320 px), for the blurs and outlines: sampling it is cheap and needs no mipmaps (generating mipmaps
// of a camera texture every frame is slow on phones and unreliable on iPhone).
// uW: up to three "lenses" (centre, radius, strength) that enlarge what is under them: big eyes,
// big head. They move where every pixel is read from, so the person, the mask and the outlines move together.
const FS = `#version 300 es
precision highp float;
in vec2 v; out vec4 o;
uniform sampler2D uVid, uMask, uBg, uSmall;
uniform int uBgMode, uStyle; uniform float uBlur, uTouch, uLow, uTime, uAspect;
uniform vec3 uR, uG, uB; uniform vec3 uOff;
uniform vec4 uBgMap, uCrop; uniform vec2 uPx;
uniform vec4 uW[3];
vec3 blurS(vec2 q, float r){
  vec3 s = texture(uSmall, q).rgb;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * .5235988 + (r > 2. ? .26 : 0.);
    vec2 d = vec2(cos(a), sin(a)) * uPx;
    s += texture(uSmall, q + d * r).rgb;
    s += texture(uSmall, q + d * r * .62).rgb;
    s += texture(uSmall, q + d * r * .3).rgb;
  }
  return s / 37.;
}
float lumS(vec2 q){ return dot(texture(uSmall, q).rgb, vec3(.299, .587, .114)); }
// Outline strength (Sobel on the small copy).
float edge(vec2 q){
  vec2 e = uPx;
  float tl = lumS(q + vec2(-e.x, -e.y)), t = lumS(q + vec2(0., -e.y)), tr = lumS(q + vec2(e.x, -e.y));
  float l = lumS(q + vec2(-e.x, 0.)), r = lumS(q + vec2(e.x, 0.));
  float bl = lumS(q + vec2(-e.x, e.y)), b = lumS(q + vec2(0., e.y)), br = lumS(q + vec2(e.x, e.y));
  float gx = tr + 2. * r + br - tl - 2. * l - bl;
  float gy = bl + 2. * b + br - tl - 2. * t - tr;
  return length(vec2(gx, gy));
}
vec3 cam(vec2 q){ return texture(uVid, q * uCrop.xy + uCrop.zw).rgb; }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 hue(float h){ return clamp(abs(mod(h * 6. + vec3(0., 4., 2.), 6.) - 3.) - 1., 0., 1.); }
void main(){
  vec2 q = v;
  for (int i = 0; i < 3; i++) {
    vec4 w = uW[i];
    if (w.z <= 0.) continue;
    vec2 d = (q - w.xy) * vec2(uAspect, 1.);
    float f = clamp(length(d) / w.z, 0., 1.);
    q = w.xy + (q - w.xy) * (1. - w.w * (1. - f * f));
  }
  if (uStyle == 6) {
    // Pixel art: one colour per block, about 56 blocks across.
    vec2 n = vec2(56., 56. / uAspect);
    q = (floor(q * n) + .5) / n;
  }
  vec3 c = cam(q);
  if (uStyle == 4) {
    // Old video tape: colours slipping sideways, a rolling line, grain.
    float j = (hash(vec2(floor(uTime * 12.), floor(q.y * 90.))) - .5) * .004;
    float tear = smoothstep(.985, 1., sin(q.y * 3. - uTime * 1.7)) * .02;
    c = vec3(cam(q + vec2(.006 + j + tear, 0.)).r, cam(q + vec2(j + tear, 0.)).g, cam(q - vec2(.006 - j - tear, 0.)).b);
  }
  float m = 1.;
  if (uBgMode > 0) m = smoothstep(.35, .75, texture(uMask, q).r);
  if (uTouch > 0.) { vec3 b = blurS(q, 1.4); float d = length(c - b); c = mix(c, b, uTouch * exp(-d * d * 60.) * m); }
  if (uBgMode == 1) c = mix(blurS(q, uBlur), c, m);
  else if (uBgMode == 2) c = mix(texture(uBg, v * uBgMap.xy + uBgMap.zw).rgb, c, m);
  if (uLow > 0.) c = min(pow(c, vec3(1. / (1. + uLow * .8))) * (1. + uLow * .12), 1.);
  c = vec3(dot(uR, c), dot(uG, c), dot(uB, c)) + uOff;
  if (uStyle == 1) {
    // Cartoon: flat colours with dark outlines.
    vec3 s = mix(c, blurS(q, 1.), .6);
    c = floor(s * 5. + .5) / 5.;
    c = mix(c, vec3(.06), smoothstep(.28, .55, edge(q)));
  } else if (uStyle == 2) {
    // Pencil sketch on paper.
    float e = smoothstep(.08, .45, edge(q));
    float l = dot(c, vec3(.299, .587, .114));
    float shade = .82 + .18 * smoothstep(.15, .6, l);
    float grain = .97 + .03 * hash(q * 900.);
    c = vec3(1., .98, .94) * shade * grain * (1. - e * .85);
  } else if (uStyle == 3) {
    // Neon: glowing outlines whose colour turns slowly, on a dark picture.
    float e = smoothstep(.12, .5, edge(q));
    c = c * .18 + hue(fract(uTime * .08 + q.y * .5)) * e * 1.4;
  } else if (uStyle == 4) {
    c *= .9 + .1 * sin(q.y * 900.);
    c += (hash(q * 700. + uTime) - .5) * .07;
  } else if (uStyle == 5) {
    // Heat camera: dark blue (cold) to white (hot), from brightness.
    float l = dot(c, vec3(.299, .587, .114));
    c = l < .25 ? mix(vec3(0., 0., .2), vec3(.45, 0., .75), l * 4.)
      : l < .5 ? mix(vec3(.45, 0., .75), vec3(.95, .1, .2), (l - .25) * 4.)
      : l < .75 ? mix(vec3(.95, .1, .2), vec3(1., .8, 0.), (l - .5) * 4.)
      : mix(vec3(1., .8, 0.), vec3(1.), (l - .75) * 4.);
  }
  o = vec4(clamp(c, 0., 1.), 1.);
}`;

type Pt = { x: number; y: number };

/** Long side of the picture sent with effects on: plenty for a phone screen, and keeps the phone cool. */
const OUT_LONG = 960;
/** Long side of the small copy the blurs and the face and background models work on. */
const SMALL_LONG = 320;
/** How long a face that is no longer found keeps its effect, in ms (VideoEffects.java too). */
const FACE_KEPT = 400;

/** iPhone and Mac Safari run MediaPipe more reliably on the processor than on the graphics chip. */
function preferCpu() {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Android|Edg\//.test(ua);
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

// ---------- face tracking helpers ----------
type Lm = { x: number; y: number };

/**
 * Steadies the face points between frames with the "1€ filter" (Casiez, Roussel & Vogel, CHI 2012,
 * public method): strong smoothing while the face is still (no trembling glasses), light smoothing
 * while it moves (no lag). Speeds are measured in face widths per second, so it behaves the same near or far.
 */
class LandmarkSmoother {
  private x: Float32Array | null = null;
  private dx: Float32Array | null = null;
  private t = 0;
  constructor(private minCut = 1.5, private beta = 3, private dCut = 1) {}
  reset() {
    this.x = this.dx = null;
  }
  private static alpha(dt: number, cut: number) {
    const tau = 1 / (2 * Math.PI * cut);
    return 1 / (1 + tau / dt);
  }
  apply(lm: Lm[], w: number, h: number, ts: number): Pt[] {
    const n = lm.length * 2;
    const raw = new Float32Array(n);
    for (let i = 0; i < lm.length; i++) {
      raw[i * 2] = lm[i].x * w;
      raw[i * 2 + 1] = lm[i].y * h;
    }
    const size = lm.length > 454 ? Math.hypot(raw[908] - raw[468], raw[909] - raw[469]) || w * 0.3 : w * 0.3;
    if (!this.x || this.x.length !== n || ts - this.t > 600) {
      this.x = raw;
      this.dx = new Float32Array(n);
      this.t = ts;
    } else {
      const dt = Math.max(0.001, (ts - this.t) / 1000);
      this.t = ts;
      const x = this.x;
      const dx = this.dx!;
      const aD = LandmarkSmoother.alpha(dt, this.dCut);
      for (let i = 0; i < n; i++) {
        const d = (raw[i] - x[i]) / size / dt;
        dx[i] += aD * (d - dx[i]);
        const a = LandmarkSmoother.alpha(dt, this.minCut + this.beta * Math.abs(dx[i]));
        x[i] += a * (raw[i] - x[i]);
      }
    }
    const x = this.x;
    const out: Pt[] = new Array(lm.length);
    for (let i = 0; i < lm.length; i++) out[i] = { x: x[i * 2], y: x[i * 2 + 1] };
    return out;
  }
}

/** What the face is doing, 0 to 1 (from MediaPipe's "blendshapes"). */
type Expr = { jaw: number; smile: number; brows: number };
const NO_EXPR: Expr = { jaw: 0, smile: 0, brows: 0 };
function readExpr(cats: { categoryName: string; score: number }[] | undefined, prev: Expr): Expr {
  if (!cats?.length) return prev;
  const g = (n: string) => cats.find((c) => c.categoryName === n)?.score ?? 0;
  const next = { jaw: g("jawOpen"), smile: (g("mouthSmileLeft") + g("mouthSmileRight")) / 2, brows: g("browInnerUp") };
  return { jaw: prev.jaw * 0.4 + next.jaw * 0.6, smile: prev.smile * 0.4 + next.smile * 0.6, brows: prev.brows * 0.4 + next.brows * 0.6 };
}

/** The lenses the shader applies (centre x, centre y, radius, strength), in picture units (height = 1). */
const NO_LENS = new Float32Array(12);
function lenses(face: FaceId, p: Pt[] | null, w: number, h: number): Float32Array {
  if (!p || (face !== "bigEyes" && face !== "bigHead")) return NO_LENS;
  const out = new Float32Array(12);
  if (face === "bigEyes") {
    const eyeW = dist(p[33], p[133]);
    [mid(p[159], p[145]), mid(p[386], p[374])].forEach((e, i) => out.set([e.x / w, e.y / h, (eyeW * 2.1) / h, 0.5], i * 4));
  } else {
    const c = mid(p[10], p[152]);
    out.set([c.x / w, (c.y - dist(p[10], p[152]) * 0.05) / h, (dist(p[10], p[152]) * 1.0) / h, 0.34], 0);
  }
  return out;
}

// ---------- particles (fire, hearts, confetti), drawn over the picture ----------
type Part = { k: "fire" | "heart" | "confetti"; x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; rot: number; vr: number; col: string };
const MAX_PARTS = 220;
export class Particles {
  private list: Part[] = [];
  private last = 0;
  clear() {
    this.list = [];
  }
  add(p: Omit<Part, "age">) {
    if (this.list.length >= MAX_PARTS) this.list.shift();
    this.list.push({ ...p, age: 0 });
  }
  step(c: CanvasRenderingContext2D, ts: number) {
    const dt = this.last ? Math.min(0.05, (ts - this.last) / 1000) : 0.033;
    this.last = ts;
    if (!this.list.length) return;
    const keep: Part[] = [];
    for (const p of this.list) {
      p.age += dt;
      if (p.age >= p.life) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.k === "confetti") p.vy += p.size * 14 * dt; // falls
      if (p.k === "fire") p.vy -= p.size * 9 * dt; // hot air rises
      if (p.k === "heart") p.vx += Math.sin(p.age * 6 + p.rot) * p.size * 2 * dt; // sways
      keep.push(p);
      const k = p.age / p.life;
      c.save();
      c.translate(p.x, p.y);
      if (p.k === "fire") {
        const r = p.size * (0.7 + k * 2.2);
        c.globalCompositeOperation = "lighter";
        const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
        const a = (1 - k) * 0.85;
        g.addColorStop(0, k < 0.35 ? `rgba(255,245,180,${a})` : `rgba(255,170,40,${a})`);
        g.addColorStop(0.5, k < 0.5 ? `rgba(255,120,20,${a * 0.7})` : `rgba(220,50,20,${a * 0.6})`);
        g.addColorStop(1, "rgba(120,20,10,0)");
        c.fillStyle = g;
        c.beginPath();
        c.arc(0, 0, r, 0, Math.PI * 2);
        c.fill();
      } else if (p.k === "heart") {
        c.globalAlpha = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.6) / 0.4);
        c.rotate(Math.sin(p.rot) * 0.3);
        c.fillStyle = p.col;
        heart(c, p.size * (0.7 + Math.min(1, k * 4) * 0.3));
      } else {
        c.globalAlpha = 1 - Math.max(0, (k - 0.7) / 0.3);
        c.rotate(p.rot);
        c.fillStyle = p.col;
        c.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      }
      c.restore();
    }
    this.list = keep;
  }
}
const rnd = (a: number, b: number) => a + Math.random() * (b - a);


export class EffectsEngine {
  /** Long side of the picture sent: 960 for calls; lives ask for more (they are watched full screen). */
  constructor(private outLong = OUT_LONG) {}

  private state: EffectsState = NO_EFFECTS;
  private input: MediaStreamTrack | null = null;
  private video: HTMLVideoElement | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private glCanvas: HTMLCanvasElement | null = null;
  private out2d: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private small: HTMLCanvasElement | null = null;
  private sctx: CanvasRenderingContext2D | null = null;
  private tex: { vid: WebGLTexture; mask: WebGLTexture; bg: WebGLTexture; small: WebGLTexture } | null = null;
  private uni: Record<string, WebGLUniformLocation | null> = {};
  private outTrack: MediaStreamTrack | null = null;
  private running = false;
  private broken = false;
  private frameReq = 0;
  private watchdog = 0;
  private lastFrameAt = 0;
  private frameNo = 0;
  private seg: Segmenter | null = null;
  private face: FaceMarker | null = null;
  private mask: Uint8Array | null = null;
  private maskSize = { w: 0, h: 0 };
  private bgId: BgId | null = null;
  private bgSize = { w: 1, h: 1 };
  private photo: ImageBitmap | null = null;
  private pts: Pt[] | null = null;
  private ptsAt = 0;
  private smooth = new LandmarkSmoother();
  private expr: Expr = NO_EXPR;
  private parts = new Particles();
  private lastFace: FaceId = "none";
  private lastTs = 0;
  /** The picture's size, fixed while the engine runs (a canvas track keeps the size it started with on iPhone). */
  private w = 0;
  private h = 0;
  onStatus: (s: EffectsStatus) => void = () => {};
  /** The engine can no longer draw (graphics memory taken back by the phone): send the plain camera. */
  onFail: () => void = () => {};

  get failed() {
    return this.broken;
  }

  /** Starts (or updates) the effects on this camera track and returns the track to send. */
  async start(input: MediaStreamTrack, state: EffectsState): Promise<MediaStreamTrack> {
    if (this.broken) throw new Error("effects-broken");
    this.state = state;
    if (!this.gl) this.setup();
    if (this.input !== input) {
      this.input = input;
      this.video!.srcObject = new MediaStream([input]);
      await this.video!.play().catch(() => {});
    }
    if (!this.w) {
      // The canvas must have its final size BEFORE its track is made: Safari keeps the size a canvas
      // had when captureStream was called (the default 300 x 150, which stretched and blurred the picture).
      const { w, h } = await this.cameraSize(input);
      const k = Math.min(1, this.outLong / Math.max(w, h));
      this.w = even(w * k);
      this.h = even(h * k);
      this.glCanvas!.width = this.out2d!.width = this.w;
      this.glCanvas!.height = this.out2d!.height = this.h;
      const ks = SMALL_LONG / Math.max(this.w, this.h);
      this.small!.width = even(this.w * ks);
      this.small!.height = even(this.h * ks);
      this.gl!.viewport(0, 0, this.w, this.h);
      this.bgId = null;
      this.mask = null;
      this.ctx!.fillStyle = "#000";
      this.ctx!.fillRect(0, 0, this.w, this.h);
    }
    if (!this.outTrack || this.outTrack.readyState === "ended") {
      this.outTrack = (this.out2d as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(30).getVideoTracks()[0];
      if (!this.outTrack) throw new Error("capture");
      (this.outTrack as MediaStreamTrack & { contentHint?: string }).contentHint = "motion";
    }
    if (!this.running) {
      this.running = true;
      this.lastFrameAt = performance.now();
      this.loop();
      this.watchdog = window.setInterval(this.watch, 1000);
    }
    void this.loadModels();
    return this.outTrack;
  }

  update(state: EffectsState) {
    this.state = state;
    void this.loadModels();
  }

  /** A photo of the member's own for the background. */
  async setPhoto(file: Blob) {
    this.photo?.close();
    this.photo = await createImageBitmap(file);
    this.bgId = null;
  }

  /** Back from another app or the lock screen: the hidden player may have been paused. */
  resume() {
    if (this.running && this.video?.paused) void this.video.play().catch(() => {});
  }

  /** End of a call: the member's own background photo is not kept for the next one. */
  forgetPhoto() {
    this.photo?.close();
    this.photo = null;
  }

  stop() {
    this.running = false;
    window.clearInterval(this.watchdog);
    this.cancelFrame();
    this.outTrack?.stop();
    this.outTrack = null;
    if (this.video) this.video.srcObject = null;
    this.input = null;
    // The next start sizes the picture again (the next camera may be held the other way).
    this.w = this.h = 0;
    this.pts = null;
    this.smooth.reset();
    this.parts.clear();
  }

  /** The camera's picture size, read from the first frame (or the track's settings). */
  private async cameraSize(input: MediaStreamTrack): Promise<{ w: number; h: number }> {
    const v = this.video!;
    const t0 = performance.now();
    while (!(v.videoWidth && v.videoHeight) && performance.now() - t0 < 2500) await new Promise((r) => window.setTimeout(r, 40));
    if (v.videoWidth && v.videoHeight) return { w: v.videoWidth, h: v.videoHeight };
    const s = input.getSettings?.() ?? {};
    if (s.width && s.height) {
      // Settings give the sensor's landscape size; a phone held upright shows it upright.
      const portrait = typeof window !== "undefined" && window.innerHeight > window.innerWidth;
      const [a, b] = [Math.max(s.width, s.height), Math.min(s.width, s.height)];
      return portrait ? { w: b, h: a } : { w: a, h: b };
    }
    return { w: 720, h: 1280 };
  }

  private cancelFrame() {
    const v = this.video as (HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void }) | null;
    v?.cancelVideoFrameCallback?.(this.frameReq);
    cancelAnimationFrame(this.frameReq);
  }

  private watch = () => {
    if (!this.running || !this.video) return;
    if (this.video.paused) void this.video.play().catch(() => {});
    // No frame for 2 s while the camera is live: the frame callback was lost, start the loop again.
    if (performance.now() - this.lastFrameAt > 2000 && this.input?.readyState === "live" && !document.hidden) {
      this.cancelFrame();
      this.lastFrameAt = performance.now();
      this.loop();
    }
  };

  private async loadModels() {
    const needSeg = this.state.bg !== "none" && !this.seg;
    const needFace = this.state.face !== "none" && !this.face;
    if (!needSeg && !needFace) return;
    this.onStatus("loading");
    try {
      if (needSeg) this.seg = await segmenter();
      if (needFace) this.face = await faceMarker();
      this.onStatus("ready");
    } catch (e) {
      console.warn("effects: model failed", e);
      this.onStatus("error");
    }
  }

  private setup() {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("muted", "");
    (video as HTMLVideoElement & { disablePictureInPicture?: boolean }).disablePictureInPicture = true;
    // In the page (but invisible): iPhone may stop decoding a camera player that is not in the page.
    const host = document.createElement("div");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1";
    video.style.cssText = "width:2px;height:2px";
    host.appendChild(video);
    document.body.appendChild(host);
    this.video = video;
    this.glCanvas = document.createElement("canvas");
    this.out2d = document.createElement("canvas");
    this.ctx = this.out2d.getContext("2d");
    this.small = document.createElement("canvas");
    this.sctx = this.small.getContext("2d", { willReadFrequently: false });
    const gl = this.glCanvas.getContext("webgl2", { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false });
    if (!gl || !this.ctx || !this.sctx) throw new Error("webgl2");
    this.glCanvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.broken = true;
      this.stop();
      this.onStatus("error");
      this.onFail();
    });
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const mk = (unit: number) => {
      const t = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      return t;
    };
    this.tex = { vid: mk(0), mask: mk(1), bg: mk(2), small: mk(3) };
    for (const n of ["uVid", "uMask", "uBg", "uSmall", "uBgMode", "uBlur", "uTouch", "uLow", "uR", "uG", "uB", "uOff", "uBgMap", "uCrop", "uPx", "uStyle", "uTime", "uAspect", "uW"]) this.uni[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(this.uni.uVid, 0);
    gl.uniform1i(this.uni.uMask, 1);
    gl.uniform1i(this.uni.uBg, 2);
    gl.uniform1i(this.uni.uSmall, 3);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.gl = gl;
  }

  private loop = () => {
    if (!this.running || !this.video) return;
    const v = this.video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    try {
      this.frame();
    } catch (e) {
      console.warn("effects: frame failed", e);
    }
    this.frameReq = v.requestVideoFrameCallback ? v.requestVideoFrameCallback(this.loop) : requestAnimationFrame(this.loop);
  };

  private frame() {
    const video = this.video!;
    const gl = this.gl!;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || video.readyState < 2 || !this.w) return;
    this.lastFrameAt = performance.now();
    const w = this.w;
    const h = this.h;
    // "Cover": the part of the camera frame that fills our fixed picture, centred.
    const ra = w / h;
    let sw = vw;
    let sh = vh;
    if (vw / vh > ra) sw = vh * ra;
    else sh = vw / ra;
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;
    const small = this.small!;
    this.sctx!.drawImage(video, sx, sy, sw, sh, 0, 0, small.width, small.height);

    const s = this.state;
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    this.frameNo++;

    // Background: person mask from the segmenter, computed on the small copy (same framing as the output).
    let bgMode = 0;
    if (s.bg !== "none" && this.seg) {
      try {
        this.seg.segmentForVideo(small, ts, (r) => {
          const m = r.confidenceMasks?.[0];
          if (!m) return;
          const f = m.getAsFloat32Array();
          // Blended with the previous mask: the outline of the person stops shimmering from frame to frame.
          const fresh = !this.mask || this.mask.length !== f.length;
          if (fresh) this.mask = new Uint8Array(f.length);
          const mk = this.mask!;
          if (fresh) for (let i = 0; i < f.length; i++) mk[i] = f[i] * 255;
          else for (let i = 0; i < f.length; i++) mk[i] = mk[i] * 0.35 + f[i] * 165.75;
          this.maskSize = { w: m.width, h: m.height };
        });
      } catch (e) {
        console.warn("effects: segmentation failed", e);
      }
      if (this.mask) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.tex!.mask);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.maskSize.w, this.maskSize.h, 0, gl.RED, gl.UNSIGNED_BYTE, this.mask);
        bgMode = s.bg === "blur" || s.bg === "blurLight" ? 1 : 2;
        if (bgMode === 2) this.prepareBg(s.bg);
      }
    }

    // Face tracking first: the lenses (big eyes, big head) need the face before the picture is drawn.
    // Every other frame is enough (and keeps the phone cool); the last position is kept for a moment
    // so the effect does not flicker when tracking slips, and smoothed so it does not tremble.
    if (s.face !== this.lastFace) {
      this.lastFace = s.face;
      this.parts.clear();
    }
    const faceOn = s.face !== "none" && this.face;
    // A position too old to draw is read again at once: without it a picture that took long (a busy
    // phone, a page in the background) made the crown blink off on the next one.
    if (faceOn && (this.frameNo % 2 === 0 || !this.pts || ts - this.ptsAt >= FACE_KEPT)) {
      try {
        const r = this.face!.detectForVideo(small, ts);
        const lm = r.faceLandmarks?.[0];
        if (lm) {
          this.pts = this.smooth.apply(lm, w, h, ts);
          this.ptsAt = ts;
          this.expr = readExpr(r.faceBlendshapes?.[0]?.categories, this.expr);
        }
      } catch (e) {
        console.warn("effects: face tracking failed", e);
      }
    }
    const pts = faceOn && this.pts && ts - this.ptsAt < FACE_KEPT ? this.pts : null;
    if (!pts) this.expr = NO_EXPR;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex!.vid);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    if (s.touch || bgMode === 1 || needsSmall(s.filter)) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.tex!.small);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, small);
    }

    const m = MATRICES[s.filter] ?? ID;
    gl.uniform3f(this.uni.uR, m[0], m[1], m[2]);
    gl.uniform3f(this.uni.uG, m[4], m[5], m[6]);
    gl.uniform3f(this.uni.uB, m[8], m[9], m[10]);
    gl.uniform3f(this.uni.uOff, m[3], m[7], m[11]);
    gl.uniform4f(this.uni.uCrop, sw / vw, sh / vh, sx / vw, sy / vh);
    gl.uniform2f(this.uni.uPx, 1 / small.width, 1 / small.height);
    gl.uniform1i(this.uni.uBgMode, bgMode);
    gl.uniform1i(this.uni.uStyle, STYLE[s.filter] ?? 0);
    gl.uniform1f(this.uni.uTime, (ts / 1000) % 1000);
    gl.uniform1f(this.uni.uAspect, ra);
    gl.uniform4fv(this.uni.uW, lenses(s.face, pts, w, h));
    gl.uniform1f(this.uni.uBlur, s.bg === "blurLight" ? 3.5 : 7);
    gl.uniform1f(this.uni.uTouch, s.touch ? 0.7 : 0);
    gl.uniform1f(this.uni.uLow, s.lowLight ? 1 : 0);
    if (bgMode === 2) {
      // "cover": fill the frame with the background, cropping what sticks out
      const rb = this.bgSize.w / this.bgSize.h;
      const bx = ra < rb ? ra / rb : 1;
      const by = ra < rb ? 1 : rb / ra;
      gl.uniform4f(this.uni.uBgMap, bx, by, (1 - bx) / 2, (1 - by) / 2);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const ctx = this.ctx!;
    ctx.drawImage(this.glCanvas!, 0, 0);

    if (pts) drawFace(ctx, s.face, pts, ts / 1000, this.expr, this.parts);
    this.parts.step(ctx, ts);
  }

  private prepareBg(id: BgId) {
    if (this.bgId === id) return;
    const gl = this.gl!;
    let src: TexImageSource | null = null;
    if (id === "photo") {
      if (!this.photo) return;
      src = this.photo;
      this.bgSize = { w: this.photo.width, h: this.photo.height };
    } else {
      const c = paintBackground(id, Math.max(2, Math.round(this.w / 2)), Math.max(2, Math.round(this.h / 2)));
      src = c;
      this.bgSize = { w: c.width, h: c.height };
    }
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.tex!.bg);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.bgId = id;
  }
}

// ---------- face effects, drawn with plain canvas paths (our own artwork) ----------
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function heart(c: CanvasRenderingContext2D, s: number) {
  c.beginPath();
  c.moveTo(0, s * 0.35);
  c.bezierCurveTo(-s * 0.9, -s * 0.25, -s * 0.45, -s * 0.95, 0, -s * 0.45);
  c.bezierCurveTo(s * 0.45, -s * 0.95, s * 0.9, -s * 0.25, 0, s * 0.35);
  c.fill();
}

export function drawFace(c: CanvasRenderingContext2D, id: FaceId, p: Pt[], t: number, ex: Expr, parts: Particles) {
  const L = p[234];
  const R = p[454];
  const w = dist(L, R);
  if (w < 20) return;
  const roll = Math.atan2(p[263].y - p[33].y, p[263].x - p[33].x);
  const eyeL = mid(p[159], p[145]);
  const eyeR = mid(p[386], p[374]);
  const eyeW = dist(p[33], p[133]);
  const top = p[10];
  const nose = p[4];
  const mouthOpen = dist(p[13], p[14]) / w;
  // Mouth open: from the expression model when it answers, else from the lips' gap.
  const jaw = Math.max(ex.jaw, Math.min(1, Math.max(0, (mouthOpen - 0.04) * 8)));
  const down = { x: -Math.sin(roll), y: Math.cos(roll) };
  const right = { x: Math.cos(roll), y: Math.sin(roll) };
  const lip = p[14];
  const cheekL = mid(p[50], p[205]);
  const cheekR = mid(p[280], p[425]);
  const at = (q: Pt, fn: () => void, rot = roll) => {
    c.save();
    c.translate(q.x, q.y);
    c.rotate(rot);
    fn();
    c.restore();
  };
  const tongue = (len: number) =>
    at(lip, () => {
      c.fillStyle = "#e8576e";
      c.strokeStyle = "#b8324a";
      c.lineWidth = w * 0.012;
      c.beginPath();
      const tw = w * 0.17;
      c.moveTo(-tw / 2, 0);
      c.lineTo(-tw / 2, len);
      c.quadraticCurveTo(0, len + tw * 0.9, tw / 2, len);
      c.lineTo(tw / 2, 0);
      c.closePath();
      c.fill();
      c.stroke();
      c.beginPath();
      c.moveTo(0, len * 0.15);
      c.lineTo(0, len * 0.85);
      c.stroke();
    });

  switch (id) {
    case "puppy": {
      // Floppy ears hanging from the top of the head, swaying a little.
      for (const side of [-1, 1]) {
        at(top, () => {
          c.translate(side * w * 0.36, w * 0.04);
          c.rotate(side * (0.18 + Math.sin(t * 2.6 + side) * 0.05));
          const L2 = w * 0.5;
          const W2 = w * 0.26;
          const g = c.createLinearGradient(0, 0, 0, L2);
          g.addColorStop(0, "#9a6435");
          g.addColorStop(1, "#5c3519");
          c.fillStyle = g;
          c.beginPath();
          c.moveTo(-side * W2 * 0.25, -w * 0.02);
          c.bezierCurveTo(side * W2 * 0.9, -w * 0.06, side * W2 * 1.25, L2 * 0.55, side * W2 * 0.7, L2);
          c.bezierCurveTo(side * W2 * 0.35, L2 * 1.08, -side * W2 * 0.1, L2 * 0.8, -side * W2 * 0.15, L2 * 0.45);
          c.closePath();
          c.fill();
          const g2 = c.createLinearGradient(0, 0, 0, L2);
          g2.addColorStop(0, "#c48a5a");
          g2.addColorStop(1, "#8a5532");
          c.fillStyle = g2;
          c.beginPath();
          c.moveTo(side * W2 * 0.12, L2 * 0.12);
          c.bezierCurveTo(side * W2 * 0.7, L2 * 0.12, side * W2 * 0.85, L2 * 0.6, side * W2 * 0.6, L2 * 0.85);
          c.bezierCurveTo(side * W2 * 0.35, L2 * 0.9, side * W2 * 0.1, L2 * 0.6, side * W2 * 0.12, L2 * 0.12);
          c.fill();
        });
      }
      at(nose, () => {
        c.fillStyle = "#a8744a";
        c.beginPath();
        c.ellipse(0, w * 0.04, w * 0.16, w * 0.11, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "#1c1210";
        c.beginPath();
        c.ellipse(0, -w * 0.005, w * 0.07, w * 0.045, 0, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "#ffffff70";
        c.beginPath();
        c.ellipse(-w * 0.02, -w * 0.02, w * 0.02, w * 0.01, 0, 0, Math.PI * 2);
        c.fill();
      });
      if (mouthOpen > 0.06) tongue(w * Math.min(0.32, mouthOpen * 2.6));
      break;
    }
    case "tongue":
      tongue(w * (mouthOpen > 0.05 ? Math.min(0.38, 0.14 + mouthOpen * 2.4) : 0.1));
      break;
    case "hearts": {
      const pulse = 1 + Math.sin(t * 6) * 0.08;
      c.fillStyle = "#ff2e63";
      for (const e of [eyeL, eyeR]) at(e, () => heart(c, eyeW * 1.35 * pulse));
      c.fillStyle = "#ff6f91cc";
      for (let i = 0; i < 5; i++) {
        const a = t * 0.8 + (i * Math.PI * 2) / 5;
        const q = { x: top.x + Math.cos(a) * w * 0.62, y: top.y + w * 0.1 + Math.sin(a) * w * 0.25 };
        at(q, () => heart(c, w * 0.08), 0);
      }
      // A smile sends hearts flying up from the cheeks.
      if (ex.smile > 0.4 && Math.random() < 0.25 + ex.smile * 0.4) {
        const q = Math.random() < 0.5 ? cheekL : cheekR;
        parts.add({ k: "heart", x: q.x, y: q.y, vx: rnd(-0.3, 0.3) * w, vy: -rnd(0.9, 1.5) * w, life: rnd(1.4, 2.1), size: w * rnd(0.07, 0.12), rot: rnd(0, 6), vr: 0, col: ["#ff2e63", "#ff6f91", "#ff9ab3", "#e0245e"][Math.floor(Math.random() * 4)] });
      }
      break;
    }
    case "shades":
      at(mid(eyeL, eyeR), () => {
        const d = dist(eyeL, eyeR);
        const lw = eyeW * 1.55;
        const lh = eyeW * 1.05;
        const g = c.createLinearGradient(0, -lh, 0, lh);
        g.addColorStop(0, "#2a2f38");
        g.addColorStop(1, "#05070a");
        c.fillStyle = g;
        c.strokeStyle = "#c9a227";
        c.lineWidth = w * 0.014;
        for (const side of [-1, 1]) {
          c.beginPath();
          c.roundRect(side * d / 2 - lw / 2, -lh / 2, lw, lh, lh * 0.45);
          c.fill();
          c.stroke();
          c.fillStyle = "#ffffff33";
          c.beginPath();
          c.ellipse(side * d / 2 - lw * 0.2, -lh * 0.15, lw * 0.12, lh * 0.08, -0.5, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = g;
        }
        c.beginPath();
        c.moveTo(-d / 2 + lw / 2, -lh * 0.15);
        c.quadraticCurveTo(0, -lh * 0.4, d / 2 - lw / 2, -lh * 0.15);
        c.stroke();
      });
      break;
    case "crown":
      at(top, () => {
        const cw = w * 0.78;
        const ch = w * 0.34;
        const y0 = -w * 0.06;
        const g = c.createLinearGradient(0, y0 - ch, 0, y0);
        g.addColorStop(0, "#ffe27a");
        g.addColorStop(1, "#d39b14");
        c.fillStyle = g;
        c.strokeStyle = "#9c6b00";
        c.lineWidth = w * 0.012;
        c.beginPath();
        c.moveTo(-cw / 2, y0);
        const peaks = 5;
        for (let i = 0; i <= peaks * 2; i++) {
          const x = -cw / 2 + (cw * i) / (peaks * 2);
          c.lineTo(x, i % 2 === 0 ? y0 - ch : y0 - ch * 0.45);
        }
        c.lineTo(cw / 2, y0);
        c.closePath();
        c.fill();
        c.stroke();
        const jewels = ["#e63946", "#2a9d8f", "#e63946"];
        jewels.forEach((col, i) => {
          c.fillStyle = col;
          c.beginPath();
          c.arc(-cw / 4 + (i * cw) / 4, y0 - ch * 0.2, w * 0.032, 0, Math.PI * 2);
          c.fill();
        });
      });
      break;
    case "civ":
      for (const q of [cheekL, cheekR]) {
        at(q, () => {
          const sw = w * 0.045;
          ["#f77f00", "#f7f7f2", "#009e60"].forEach((col, i) => {
            c.fillStyle = col;
            c.globalAlpha = 0.88;
            c.beginPath();
            c.roundRect((i - 1.5) * sw, -w * 0.08, sw, w * 0.16, sw * 0.3);
            c.fill();
          });
          c.globalAlpha = 1;
        });
      }
      break;
    case "tears":
      for (const e of [eyeL, eyeR]) {
        for (let i = 0; i < 3; i++) {
          const ph = (t * 0.9 + i / 3) % 1;
          at(e, () => {
            c.fillStyle = `rgba(90,170,255,${0.9 - ph * 0.6})`;
            const y = eyeW * 0.6 + ph * w * 0.55;
            const r = eyeW * (0.22 - ph * 0.05);
            c.beginPath();
            c.moveTo(0, y - r * 1.8);
            c.quadraticCurveTo(r * 1.1, y, 0, y + r);
            c.quadraticCurveTo(-r * 1.1, y, 0, y - r * 1.8);
            c.fill();
          });
        }
      }
      break;
    case "party": {
      at(top, () => {
        c.rotate(-0.25);
        const hh = w * 0.55;
        const g = c.createLinearGradient(-w * 0.2, 0, w * 0.2, 0);
        g.addColorStop(0, "#7b2ff7");
        g.addColorStop(1, "#f107a3");
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(-w * 0.2, -w * 0.02);
        c.lineTo(0, -w * 0.02 - hh);
        c.lineTo(w * 0.2, -w * 0.02);
        c.closePath();
        c.fill();
        c.fillStyle = "#ffd23f";
        c.beginPath();
        c.arc(0, -w * 0.02 - hh, w * 0.05, 0, Math.PI * 2);
        c.fill();
      });
      const cols = ["#ffd23f", "#3bceac", "#ee4266", "#540d6e", "#0ead69"];
      for (let i = 0; i < 18; i++) {
        const ph = (t * 0.35 + i / 18) % 1;
        const x = top.x + Math.sin(i * 12.9) * w * 0.9;
        const y = top.y - w * 0.4 + ph * w * 1.9;
        c.save();
        c.translate(x, y);
        c.rotate(t * 3 + i);
        c.fillStyle = cols[i % cols.length];
        c.fillRect(-w * 0.018, -w * 0.008, w * 0.036, w * 0.016);
        c.restore();
      }
      // Eyebrows up (surprise) or a shout: a burst of confetti.
      if (ex.brows > 0.45 || jaw > 0.55) {
        for (let i = 0; i < 4; i++) {
          const a = rnd(-Math.PI * 0.9, -Math.PI * 0.1);
          const sp = rnd(1.2, 2.4) * w;
          parts.add({ k: "confetti", x: top.x, y: top.y - w * 0.3, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rnd(1.4, 2.2), size: w * rnd(0.04, 0.07), rot: rnd(0, 6), vr: rnd(-9, 9), col: cols[Math.floor(Math.random() * cols.length)] });
        }
      }
      break;
    }
    case "dragon": {
      // Little horns, and fire when the mouth opens.
      for (const side of [-1, 1]) {
        at(top, () => {
          c.translate(side * w * 0.26, -w * 0.02);
          c.rotate(side * 0.35);
          c.scale(1.5, 1.5);
          const g = c.createLinearGradient(0, 0, 0, -w * 0.3);
          g.addColorStop(0, "#2f7d32");
          g.addColorStop(1, "#c9e265");
          c.fillStyle = g;
          c.beginPath();
          c.moveTo(-w * 0.07, 0);
          c.quadraticCurveTo(-w * 0.02, -w * 0.2, side * w * 0.06, -w * 0.32);
          c.quadraticCurveTo(w * 0.03, -w * 0.14, w * 0.07, 0);
          c.closePath();
          c.fill();
        });
      }
      if (jaw > 0.22) {
        const m = mid(p[13], p[14]);
        // Out of the mouth, towards the camera's bottom and sideways with the head.
        const dir = { x: m.x - nose.x, y: m.y - nose.y };
        const dl = Math.hypot(dir.x, dir.y) || 1;
        const n = 4 + Math.round(jaw * 5);
        for (let i = 0; i < n; i++) {
          const a = Math.atan2(dir.y / dl, dir.x / dl) + rnd(-0.45, 0.45);
          const sp = w * rnd(1.6, 2.8) * (0.6 + jaw);
          parts.add({ k: "fire", x: m.x + rnd(-0.03, 0.03) * w, y: m.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rnd(0.5, 0.85), size: w * rnd(0.08, 0.13), rot: 0, vr: 0, col: "" });
        }
      }
      break;
    }
    case "sash": {
      // A mayor's sash in the national colours, across the chest, with a gold rosette.
      const chin = p[152];
      const at2 = (k: number, s2: number) => ({ x: chin.x + down.x * w * k + right.x * w * s2, y: chin.y + down.y * w * k + right.y * w * s2 });
      const a0 = at2(0.3, -1.45);
      const a1 = at2(2.35, 1.2);
      const ang = Math.atan2(a1.y - a0.y, a1.x - a0.x);
      const len = dist(a0, a1);
      const bw = w * 0.34;
      c.save();
      c.translate(a0.x, a0.y);
      c.rotate(ang);
      ["#f77f00", "#f5f5f0", "#009e60"].forEach((col, i) => {
        c.fillStyle = col;
        c.fillRect(0, -bw / 2 + (i * bw) / 3, len, bw / 3 + 0.5);
      });
      c.fillStyle = "rgba(0,0,0,.18)";
      c.fillRect(0, bw / 2 - bw * 0.06, len, bw * 0.06);
      // A shine that runs along the sash.
      const sx = ((t * 0.35) % 1) * len * 1.4 - len * 0.2;
      const g = c.createLinearGradient(sx - w * 0.2, 0, sx + w * 0.2, 0);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, "rgba(255,255,255,.35)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(0, -bw / 2, len, bw);
      c.restore();
      const r0 = at2(1.45, 0.0);
      c.save();
      c.translate(r0.x, r0.y);
      for (let i = 0; i < 12; i++) {
        c.rotate(Math.PI / 6);
        c.fillStyle = i % 2 ? "#e2b23a" : "#f7d774";
        c.beginPath();
        c.ellipse(0, -w * 0.09, w * 0.035, w * 0.07, 0, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = "#c8941f";
      c.beginPath();
      c.arc(0, 0, w * 0.07, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#f7d774";
      c.beginPath();
      c.arc(0, 0, w * 0.045, 0, Math.PI * 2);
      c.fill();
      c.restore();
      break;
    }
    case "moustache":
      at(mid(nose, p[0]), () => {
        c.fillStyle = "#24160f";
        const mw = w * 0.32;
        c.beginPath();
        c.moveTo(0, -mw * 0.08);
        c.bezierCurveTo(mw * 0.25, -mw * 0.25, mw * 0.5, -mw * 0.05, mw * 0.62, -mw * 0.2);
        c.bezierCurveTo(mw * 0.55, mw * 0.12, mw * 0.25, mw * 0.18, 0, mw * 0.06);
        c.bezierCurveTo(-mw * 0.25, mw * 0.18, -mw * 0.55, mw * 0.12, -mw * 0.62, -mw * 0.2);
        c.bezierCurveTo(-mw * 0.5, -mw * 0.05, -mw * 0.25, -mw * 0.25, 0, -mw * 0.08);
        c.fill();
      });
      break;
    case "blush":
      for (const q of [cheekL, cheekR]) {
        const g = c.createRadialGradient(q.x, q.y, 0, q.x, q.y, w * 0.13);
        g.addColorStop(0, "rgba(255,105,140,.55)");
        g.addColorStop(1, "rgba(255,105,140,0)");
        c.fillStyle = g;
        c.beginPath();
        c.arc(q.x, q.y, w * 0.13, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = "#fff6c2";
      for (let i = 0; i < 6; i++) {
        const tw = (Math.sin(t * 4 + i * 1.7) + 1) / 2;
        const q = { x: top.x + Math.cos(i * 1.05) * w * 0.6, y: top.y + w * 0.15 + Math.sin(i * 1.05) * w * 0.45 };
        at(q, () => {
          const s = w * 0.035 * (0.4 + tw);
          c.beginPath();
          c.moveTo(0, -s);
          c.lineTo(s * 0.25, -s * 0.25);
          c.lineTo(s, 0);
          c.lineTo(s * 0.25, s * 0.25);
          c.lineTo(0, s);
          c.lineTo(-s * 0.25, s * 0.25);
          c.lineTo(-s, 0);
          c.lineTo(-s * 0.25, -s * 0.25);
          c.closePath();
          c.fill();
        }, 0);
      }
      break;
    default:
      break;
  }
}
