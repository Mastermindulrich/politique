"use client";

/**
 * The apps' own media tools (plugin "PolitiqueMedia": mobile/ios/App/App/PolitiqueMediaPlugin.swift
 * and mobile/android/.../PolitiqueMediaPlugin.java, same contract).
 *
 * Why native: inside a web view, every photo picked went through the page whole (a 24-megapixel
 * iPhone photo is ~100 MB once decoded), which is how a few photos on top of a video call made iOS
 * restart the page (2026-12-17). WhatsApp and Instagram size photos down in the picker, on the
 * phone, before anything else sees them. Here too: the app picks, sizes (standard 2048 px or HD
 * 4096 px), removes hidden data, converts iPhone videos to MP4, and the page only receives the
 * finished file, in 2 MB slices. Videos too since 2026-12-28 on Android (720p, VideoLight.java; the
 * iPhone app always did): a minute filmed at 1080p is 100 MB and more.
 *
 * Also: saving to the Photos library / gallery, the share sheet (Android's web view has no
 * navigator.share), the phone's own video player with picture in picture, and voice notes recorded
 * by the phone (they keep recording with the screen locked, and never fight a call for the audio).
 *
 * Every function answers null / false without the app or with an older build: callers fall back to
 * what the website does. Off switch: NEXT_PUBLIC_NATIVE_MEDIA=off.
 */

import { nativePlatform } from "./native";

export const NATIVE_MEDIA_VERSION = 1;

export type PickedFile = { id: string; mime: string; name: string; size: number; width?: number; height?: number; duration?: number; kind: "image" | "video" };
export type NativeNote = { id: string; mime: string; duration: number; peaks: number[]; size: number };

type Handle = { remove: () => Promise<void> };
type MediaPlugin = {
  info: () => Promise<{ version?: number; platform?: string }>;
  pickMedia: (o: { limit: number; hd: boolean; videos: boolean; maxVideo?: number; maxImage?: number }) => Promise<{ files: PickedFile[]; failed?: number; tooLarge?: number; stopped?: boolean }>;
  /** Newer Android builds: ends the work on the videos being prepared. */
  stopPreparing: () => Promise<void>;
  readFile: (o: { id: string; offset: number }) => Promise<{ data: string; next: number; total: number; done: boolean }>;
  dropFile: (o: { id: string }) => Promise<void>;
  saveToPhotos: (o: { url?: string; data?: string; mime?: string; name?: string }) => Promise<{ saved: boolean; reason?: string }>;
  share: (o: { url?: string; data?: string; mime?: string; name?: string; text?: string; link?: string; title?: string }) => Promise<{ shared: boolean }>;
  playVideo: (o: { url: string; time?: number }) => Promise<void>;
  recordStart: () => Promise<{ id: string }>;
  recordPause: () => Promise<{ seconds: number }>;
  recordResume: () => Promise<{ recording?: boolean } | void>;
  recordStop: () => Promise<Partial<NativeNote>>;
  recordCancel: () => Promise<void>;
  addListener: (event: string, cb: (d: never) => void) => Promise<Handle>;
};

// Boxed: a Capacitor plugin is a thenable Proxy (see lib/native-call.ts).
let cached: Promise<{ p: MediaPlugin } | null> | null = null;

function plugin(): Promise<{ p: MediaPlugin } | null> {
  if (process.env.NEXT_PUBLIC_NATIVE_MEDIA === "off") return Promise.resolve(null);
  if (typeof window === "undefined" || !nativePlatform()) return Promise.resolve(null);
  cached ??= import("@capacitor/core")
    .then(async ({ registerPlugin, Capacitor }) => {
      // Builds before this one do not have the plugin: the website's own way goes on.
      if (!Capacitor.isPluginAvailable("PolitiqueMedia")) return null;
      const p = registerPlugin<MediaPlugin>("PolitiqueMedia");
      const info = await p.info().catch(() => null);
      return info && (info.version ?? 0) >= NATIVE_MEDIA_VERSION ? { p } : null;
    })
    .catch(() => null);
  return cached;
}

export async function nativeMediaAvailable() {
  return Boolean(await plugin());
}

function bytes(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The prepared file as a File the page can preview and upload; the app's copy is then removed. */
async function fetchFile(p: MediaPlugin, f: { id: string; mime: string; name: string }): Promise<File | null> {
  const parts: BlobPart[] = [];
  let offset = 0;
  try {
    for (let guard = 0; guard < 200; guard++) {
      const r = await p.readFile({ id: f.id, offset });
      parts.push(bytes(r.data));
      offset = r.next;
      if (r.done) break;
    }
    return new File(parts, f.name, { type: f.mime });
  } catch {
    return null;
  } finally {
    void p.dropFile({ id: f.id }).catch(() => {});
  }
}

/**
 * Photos (and videos when `videos`) from the phone's own picker, already sized on the phone.
 * null: no app picker here, use the page's <input type=file>. []: the member closed the picker.
 * `onFailed`: how many of the chosen ones could not be read (still in the cloud, damaged file).
 * `max`: the largest video and photo the page can send, in bytes. A larger one is counted
 * (`onTooLarge`) and never brought into the page: a one-minute video in high quality is 100 MB and
 * more, enough for the phone to close the page of a small one. (Newer
 * Android builds do not even copy it; the size is checked here for every build.)
 * `onPreparing`: how far the phone is with the video it is making lighter, 0 to 100 (builds that
 * say it); null once nothing is being prepared. stopPreparing() ends it: the answer is then [].
 */
export async function pickNative(o: { limit: number; hd?: boolean; videos?: boolean; max?: { video: number; image: number }; onFailed?: (count: number) => void; onTooLarge?: (count: number, kind: "video" | "image") => void; onPreparing?: (percent: number | null) => void }): Promise<File[] | null> {
  const p = (await plugin())?.p;
  if (!p) return null;
  let picked: PickedFile[];
  let failed = 0;
  const tooLarge = { video: 0, image: 0 };
  let ears: Handle | undefined;
  if (o.videos && o.onPreparing) ears = await p.addListener("preparing", (d: { percent?: number }) => o.onPreparing?.(d.percent ?? 0)).catch(() => undefined);
  try {
    const r = await p.pickMedia({ limit: Math.max(1, o.limit), hd: Boolean(o.hd), videos: Boolean(o.videos), maxVideo: o.max?.video, maxImage: o.max?.image });
    if (r.stopped) return [];
    picked = r.files ?? [];
    failed = r.failed ?? 0;
    // Photos are sized down on the phone: what the app refused is a video, or a GIF when only photos were asked for.
    tooLarge[o.videos ? "video" : "image"] = r.tooLarge ?? 0;
  } catch {
    return null;
  } finally {
    void ears?.remove().catch(() => {});
    o.onPreparing?.(null);
  }
  const out: File[] = [];
  for (const f of picked) {
    if (o.max && f.size > o.max[f.kind]) {
      tooLarge[f.kind]++;
      void p.dropFile({ id: f.id }).catch(() => {});
      continue;
    }
    const file = await fetchFile(p, f);
    if (file) out.push(file);
    else failed++;
  }
  if (failed) o.onFailed?.(failed);
  for (const kind of ["image", "video"] as const) if (tooLarge[kind]) o.onTooLarge?.(tooLarge[kind], kind);
  return out;
}

/** The member gave up on the videos being prepared, or left the page. */
export async function stopPreparing() {
  await (await plugin())?.p.stopPreparing().catch(() => {});
}

/** What to tell the member when the picker could not read some of what they chose. */
export function unreadable(n: number, lang: "fr" | "en"): string {
  if (lang === "fr") return n === 1 ? "Un élément n'a pas pu être ouvert. S'il est dans le cloud, téléchargez-le d'abord, puis réessayez." : `${n} éléments n'ont pas pu être ouverts. S'ils sont dans le cloud, téléchargez-les d'abord, puis réessayez.`;
  return n === 1 ? "One item could not be opened. If it is stored in the cloud, download it first, then try again." : `${n} items could not be opened. If they are stored in the cloud, download them first, then try again.`;
}

async function asData(blobOrUrl: string): Promise<{ url?: string; data?: string; mime?: string }> {
  // The app fetches https links itself; a photo that only exists in the page (blob:) is handed over.
  if (/^https:/i.test(blobOrUrl)) return { url: blobOrUrl };
  const b = await (await fetch(blobOrUrl)).blob();
  const buf = new Uint8Array(await b.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { data: btoa(bin), mime: b.type };
}

/** Saves into the Photos library / gallery. null: no app here (the page does it its own way). */
export async function saveNative(url: string, o: { name?: string; mime?: string } = {}): Promise<"saved" | "denied" | "failed" | null> {
  const p = (await plugin())?.p;
  if (!p) return null;
  try {
    const src = await asData(url);
    const r = await p.saveToPhotos({ ...src, mime: o.mime ?? src.mime, name: o.name });
    return r.saved ? "saved" : r.reason === "denied" ? "denied" : "failed";
  } catch {
    return "failed";
  }
}

/** The phone's share sheet for a link or text (and a file when `file` is given). null: no app here. */
export async function shareNative(o: { text?: string; link?: string; title?: string; file?: string; mime?: string; name?: string }): Promise<boolean | null> {
  const p = (await plugin())?.p;
  if (!p) return null;
  try {
    const src = o.file ? await asData(o.file) : {};
    const r = await p.share({ text: o.text, link: o.link, title: o.title, name: o.name, ...src, mime: o.mime ?? (src as { mime?: string }).mime });
    return r.shared;
  } catch {
    return false;
  }
}

/** Plays a video full screen in the phone's own player. false: no app here, keep the page's player. */
export async function playNative(url: string, time = 0): Promise<boolean> {
  if (!/^https:/i.test(url)) return false;
  const p = (await plugin())?.p;
  if (!p) return false;
  try {
    await p.playVideo({ url, time });
    return true;
  } catch {
    return false;
  }
}

/** Voice notes recorded by the phone (lib/voice-recorder.ts uses this when it is there). */
export const nativeVoice = {
  available: nativeMediaAvailable,
  async start(onLevel: (value: number, seconds: number) => void, onLimit: (note: NativeNote) => void, onPaused?: (seconds: number) => void) {
    const p = (await plugin())?.p;
    if (!p) throw new Error("unsupported");
    const level = await p.addListener("level", ((d: { value: number; seconds: number }) => onLevel(d.value, d.seconds)) as (d: never) => void);
    const limit = await p.addListener("limit", ((d: NativeNote) => onLimit(d)) as (d: never) => void);
    // The phone paused by itself: a phone call took the microphone.
    const paused = await p.addListener("paused", ((d: { seconds: number }) => onPaused?.(d.seconds)) as (d: never) => void);
    try {
      await p.recordStart();
    } catch (e) {
      void level.remove();
      void limit.remove();
      void paused.remove();
      throw new Error((e as Error)?.message === "denied" ? "denied" : "unsupported");
    }
    return () => {
      void level.remove();
      void limit.remove();
      void paused.remove();
    };
  },
  pause: async () => (await plugin())?.p.recordPause().catch(() => null),
  /** False when the phone could not go on (still on a phone call): the note stays paused. */
  async resume() {
    const r = await (await plugin())?.p.recordResume().catch(() => null);
    return !r || r.recording !== false;
  },
  cancel: async () => (await plugin())?.p.recordCancel().catch(() => {}),
  async stop(): Promise<NativeNote | null> {
    const p = (await plugin())?.p;
    if (!p) return null;
    const n = await p.recordStop().catch(() => null);
    return n?.id ? (n as NativeNote) : null;
  },
  /** The recorded note as a Blob, ready to upload. */
  async blob(note: NativeNote): Promise<Blob | null> {
    const p = (await plugin())?.p;
    if (!p) return null;
    return fetchFile(p, { id: note.id, mime: note.mime, name: "vocal.m4a" });
  },
};

/**
 * Shares a link: the app's share sheet first (Android's web view has no navigator.share), then
 * the browser's. "none": neither exists here, the caller copies the link instead.
 */
export async function shareLink(o: { url: string; text?: string; title?: string }): Promise<"native" | "web" | "none"> {
  const native = await shareNative({ link: o.url, text: o.text, title: o.title });
  if (native !== null) return "native";
  if (typeof navigator !== "undefined" && navigator.share) {
    try {
      await navigator.share({ url: o.url, text: o.text, title: o.title });
    } catch {
      /* closed without sharing */
    }
    return "web";
  }
  return "none";
}
