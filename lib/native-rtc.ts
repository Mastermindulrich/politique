"use client";

/**
 * The apps' own call engine (plugin "PolitiqueRTC": mobile/ios/App/App/NativeCallEngine.swift and
 * mobile/android/.../NativeCallEngine.java, same contract).
 *
 * The page still rings, accepts, declines and sends the pushes exactly as before (lib/call-session.ts
 * and app/components/call/call-provider.tsx). Once a 1:1 call is accepted, the page hands it to the
 * app: from then on the microphone, the camera, the connection, the call's signalling and CallKit
 * are native, as in WhatsApp or FaceTime. The page only draws the call screen and passes on button
 * presses; the pictures are native views placed where the page says (data-native-video slots).
 *
 * Why: a call that lived in the web view died with it. Opening a few big photos during a video call
 * made iOS restart the web view and the call ended (2026-12-17). A native call does not care: the
 * page that comes back asks `current()` and shows the call screen again.
 *
 * The other side does not need to know: the wire protocol is the same (channel call-<id>, {k,f,t,u,d}).
 *
 * Off switch: NEXT_PUBLIC_NATIVE_CALLS=off (then every call uses the web engine, as before).
 */

import { nativePlatform } from "./native";
import type { NativeLook } from "./call-effects";
import type { NativeMember } from "./group-call";

export const NATIVE_RTC_VERSION = 1;

export type NativeSnapshot = {
  version: number;
  phase: "idle" | "connecting" | "active" | "reconnecting" | "ended";
  callId?: string;
  role?: "caller" | "callee";
  video?: boolean;
  micOn?: boolean;
  camOn?: boolean;
  facing?: "user" | "environment";
  remoteMic?: boolean;
  remoteCam?: boolean;
  remoteAway?: boolean;
  peerName?: string;
  peerAvatar?: string;
  conversationId?: string;
  peerDevice?: string;
  deviceId?: string;
  startedAt?: number;
  /** Group calls (lib/group-call.ts protocol, run by the app). */
  group?: boolean;
  members?: NativeMember[];
};

export type NativeEnded = { reason: string; site?: string; duration?: number; callId?: string };
export type NativeSig = { k: string; f: string; t?: string; u?: string; d?: unknown };

export type NativeStart = {
  callId: string;
  role: "caller" | "callee";
  deviceId: string;
  userId: string;
  peerDevice?: string;
  video: boolean;
  ice: RTCIceServer[];
  peerName: string;
  peerAvatar?: string | null;
  conversationId?: string | null;
  /** A group call: channel gcall-<id>; `me` travels with "hello" so the others can show me. */
  group?: boolean;
  me?: { id: string; display_name: string; handle: string; avatar_url: string | null };
};

/** The app's live publisher (NativeLive): `tag` is what the page stored to find its live again. */
export type NativeLiveSnapshot = {
  open: boolean;
  connected?: boolean;
  role?: "host" | "guest";
  facing?: "user" | "environment";
  mic?: boolean;
  maxHeight?: number;
  tag?: Record<string, unknown>;
};

export type Slot = { x: number; y: number; w: number; h: number; r: number; fill: boolean };

type Handle = { remove: () => Promise<void> };
export type RtcPlugin = {
  /** `effects`: the app draws video effects itself (builds older than January 2027 do not). */
  /** `heals`: the app answers "stall" (lib/call-watch.ts) itself and keeps the smaller picture on top. */
  info: () => Promise<{ version?: number; pip?: boolean; live?: boolean; effects?: number; heals?: number }>;
  start: (o: Record<string, unknown>) => Promise<NativeSnapshot>;
  current: () => Promise<NativeSnapshot>;
  hangup: (o: { reason?: string; site?: string }) => Promise<void>;
  detach: () => Promise<void>;
  setMic: (o: { on: boolean }) => Promise<void>;
  setCamera: (o: { on: boolean; facing?: "user" | "environment" }) => Promise<void>;
  setSpeaker: (o: { on: boolean }) => Promise<void>;
  send: (o: { k: string; d?: unknown }) => Promise<void>;
  layout: (o: { remote: Slot | null; local: Slot | null; top: boolean; group?: Record<string, Slot> }) => Promise<void>;
  stats: () => Promise<Record<string, number>>;
  setEffects: (o: NativeLook & { image?: string; tag: string }) => Promise<void>;
  /** The `tag` of the look being shown, if any. */
  effects: () => Promise<{ tag?: string }>;
  // Lives (lib/native-live.ts)
  liveOpen: (o: { facing: "user" | "environment"; maxHeight: number; mic: boolean; title?: string }) => Promise<NativeLiveSnapshot>;
  liveOffer: (o: { ice: { urls: string | string[]; username?: string; credential?: string }[]; role: "host" | "guest" }) => Promise<{ sdp: string; tracks: { mid: string; kind: "video" | "audio" }[] }>;
  liveAnswer: (o: { sdp: string; tag?: Record<string, unknown> }) => Promise<void>;
  liveMic: (o: { on: boolean }) => Promise<void>;
  liveCamera: (o: { facing: "user" | "environment" }) => Promise<{ facing: "user" | "environment" }>;
  liveStop: () => Promise<void>;
  liveCurrent: () => Promise<NativeLiveSnapshot>;
  addListener: (event: string, cb: (d: never) => void) => Promise<Handle>;
};

// Boxed: a Capacitor plugin is a thenable Proxy (see lib/native-call.ts).
type Box = { p: RtcPlugin; live: boolean; effects: boolean; heals: boolean };
let cached: Promise<Box | null> | null = null;

function plugin(): Promise<Box | null> {
  if (process.env.NEXT_PUBLIC_NATIVE_CALLS === "off") return Promise.resolve(null);
  if (!nativePlatform()) return Promise.resolve(null);
  cached ??= import("@capacitor/core")
    .then(async ({ registerPlugin, Capacitor }) => {
      // Builds before the native engine do not have the plugin: they keep the web engine.
      if (!Capacitor.isPluginAvailable("PolitiqueRTC")) return null;
      const p = registerPlugin<RtcPlugin>("PolitiqueRTC");
      const info = await p.info().catch(() => null);
      return info && (info.version ?? 0) >= NATIVE_RTC_VERSION ? { p, live: info.live === true, effects: (info.effects ?? 0) >= 1, heals: (info.heals ?? 0) >= 1 } : null;
    })
    .catch(() => null);
  return cached;
}

/** True when this app can take 1:1 calls over natively. */
export async function nativeRtcAvailable() {
  return Boolean(await plugin());
}

/** True when the app draws the effects of its own calls and lives (older builds do not: no button). */
export async function nativeEffectsAvailable() {
  return Boolean((await plugin())?.effects);
}

/** True when the app itself restarts its camera on "stall" (older builds: the page does it). */
export async function nativeHeals() {
  return Boolean((await plugin())?.heals);
}

/** Shows a look on the picture the app sends. Resolves true once it is ready to show, false when it could not. */
export async function setNativeEffects(look: NativeLook & { image?: string; tag: string }): Promise<boolean> {
  const b = await plugin();
  if (!b?.effects) return false;
  return b.p.setEffects(look).then(() => true, () => false);
}

/** What the page wrote with the look the app is showing now, or null. */
export async function currentNativeEffects(): Promise<string | null> {
  const b = await plugin();
  return b?.effects ? ((await b.p.effects().catch(() => null))?.tag ?? null) : null;
}

/** Hears that the app had to stop drawing effects (the plain camera is sent again). */
export function listenNativeEffects(failed: () => void): () => void {
  const h = plugin().then((b) => b?.p.addListener("effects", ((d: { state?: string }) => d.state === "failed" && failed()) as (d: never) => void));
  return () => void h.then((x) => x?.remove()).catch(() => {});
}

function supabaseRealtime() {
  return {
    realtimeUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
  };
}

/** Hands an accepted call to the app. Resolves null when the app could not take it (web engine goes on). */
export async function startNativeCall(o: NativeStart): Promise<NativeSnapshot | null> {
  const p = (await plugin())?.p;
  if (!p) return null;
  const rt = supabaseRealtime();
  if (!rt.realtimeUrl || !rt.anonKey) return null;
  try {
    return await p.start({
      ...o,
      ...rt,
      peerAvatar: o.peerAvatar ?? undefined,
      conversationId: o.conversationId ?? undefined,
      ice: o.ice.map((s) => ({ urls: s.urls, username: s.username, credential: s.credential })),
    });
  } catch {
    return null;
  }
}

/** The call the app is on right now (a page loaded again during a call shows it again). */
export async function currentNativeCall(): Promise<NativeSnapshot | null> {
  const p = (await plugin())?.p;
  if (!p) return null;
  const s = await p.current().catch(() => null);
  return s && s.phase !== "idle" && s.phase !== "ended" ? s : null;
}

/** Everything the page can ask of a native call; every call is a no-op without the app. */
export const nativeRtc = {
  hangup: (site = "page") => void plugin().then((b) => b?.p.hangup({ reason: "ended", site }).catch(() => {})),
  detach: async () => {
    await (await plugin())?.p.detach().catch(() => {});
  },
  setMic: (on: boolean) => void plugin().then((b) => b?.p.setMic({ on }).catch(() => {})),
  setCamera: (on: boolean, facing?: "user" | "environment") => void plugin().then((b) => b?.p.setCamera({ on, facing }).catch(() => {})),
  setSpeaker: (on: boolean) => void plugin().then((b) => b?.p.setSpeaker({ on }).catch(() => {})),
  send: (k: "react" | "upgrade" | "media", d?: unknown) => void plugin().then((b) => b?.p.send({ k, d }).catch(() => {})),
  layout: (remote: Slot | null, local: Slot | null, top: boolean, group?: Record<string, Slot>) => void plugin().then((b) => b?.p.layout({ remote, local, top, group }).catch(() => {})),
  stats: async () => (await (await plugin())?.p.stats().catch(() => null)) ?? null,
};

/** Hears the native call: its state, the signals the page still handles, and its end. */
export async function listenNativeCall(on: {
  state: (s: NativeSnapshot) => void;
  signal: (s: NativeSig) => void;
  ended: (e: NativeEnded) => void;
}) {
  const p = (await plugin())?.p;
  if (!p) return () => {};
  const handles = [
    p.addListener("state", on.state as (d: never) => void),
    p.addListener("signal", on.signal as (d: never) => void),
    p.addListener("ended", on.ended as (d: never) => void),
  ];
  return () => handles.forEach((h) => void h.then((x) => x.remove()).catch(() => {}));
}

/**
 * The app's live publisher, when this app has one (and NEXT_PUBLIC_NATIVE_LIVES is not "off"):
 * lib/native-live.ts wraps it. Null on the web and in builds without it.
 *
 * Boxed too: a promise that resolves with the plugin itself waits for ever, and with it "Go live".
 */
export async function nativeLivePlugin(): Promise<{ p: RtcPlugin } | null> {
  if (process.env.NEXT_PUBLIC_NATIVE_LIVES === "off") return null;
  const b = await plugin();
  return b?.live ? { p: b.p } : null;
}

/** Reads a slot element's place on screen (CSS pixels of the page) for the native video view. */
export function slotOf(el: Element | null, fill = true): Slot | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), r: radius, fill };
}
