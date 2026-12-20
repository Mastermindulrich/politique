"use client";

import { liveApi } from "@/lib/live-api";
import type { Incoming, LiveComment, LiveError, LiveState } from "@/lib/live-server";
import { supabaseBrowser } from "@/lib/supabase/client";

/**
 * Live video in the browser (and in the iPhone/Android app, which shows the same pages).
 *
 * Three small pieces, one job each:
 *   Publisher  a phone on screen sends its camera to Cloudflare (the streamer, or a guest).
 *   Receiver   a phone receives everyone on screen from Cloudflare (viewers, and the people on
 *              screen for each other).
 *   Signals    the room's comments, reactions and "something changed", checked against the
 *              server's signature before anything is believed.
 * How the picture travels and what it costs: lib/live.ts.
 */

export type Facing = "user" | "environment";
type Sdp = { type: "offer" | "answer"; sdp: string };
type Channel = ReturnType<ReturnType<typeof supabaseBrowser>["channel"]>;
export type Jwk = { kty: "EC"; crv: "P-256"; x: string; y: string };

/**
 * The versions of the picture a phone sends at once (simulcast), best first. Cloudflare gives
 * each viewer the best one their connection carries. A guest is shown smaller, so sends less.
 */
const LAYERS = {
  host1080: [
    { rid: "a", maxBitrate: 3_000_000, maxFramerate: 30, scaleResolutionDownBy: 1 },
    { rid: "b", maxBitrate: 1_000_000, maxFramerate: 30, scaleResolutionDownBy: 2 },
    { rid: "c", maxBitrate: 300_000, maxFramerate: 20, scaleResolutionDownBy: 4 },
  ],
  host720: [
    { rid: "a", maxBitrate: 1_800_000, maxFramerate: 30, scaleResolutionDownBy: 1 },
    { rid: "b", maxBitrate: 700_000, maxFramerate: 30, scaleResolutionDownBy: 2 },
    { rid: "c", maxBitrate: 200_000, maxFramerate: 20, scaleResolutionDownBy: 4 },
  ],
  guest: [
    { rid: "b", maxBitrate: 1_000_000, maxFramerate: 30, scaleResolutionDownBy: 1 },
    { rid: "c", maxBitrate: 200_000, maxFramerate: 20, scaleResolutionDownBy: 4 },
  ],
} satisfies Record<string, RTCRtpEncodingParameters[]>;

export function livesSupported() {
  return typeof window !== "undefined" && typeof RTCPeerConnection !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}
export function watchingSupported() {
  return typeof window !== "undefined" && typeof RTCPeerConnection !== "undefined";
}

/** A random name for this browser's visit, so a visitor who is not signed in is counted once. */
export function visitId(): string {
  try {
    let v = sessionStorage.getItem("pq-live-vid");
    if (!v) {
      v = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
      sessionStorage.setItem("pq-live-vid", v);
    }
    return v;
  } catch {
    return "novisitid0";
  }
}

/** The camera, as large as allowed (the phone picks the closest it has), and the microphone. */
export async function openCamera(facing: Facing, maxHeight: 720 | 1080, withAudio = true): Promise<MediaStream> {
  const long = maxHeight === 1080 ? 1920 : 1280;
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: facing }, width: { ideal: long }, height: { ideal: maxHeight }, frameRate: { ideal: 30, max: 30 } },
    audio: withAudio ? { echoCancellation: { ideal: true }, noiseSuppression: { ideal: true }, autoGainControl: { ideal: true }, channelCount: { ideal: 1 } } : false,
  });
}

/**
 * Effects on a stream that is sent (lib/live-effects.ts): the stream then carries the effects'
 * picture, and the camera's own track sits behind it. Kept here as a small hook so that viewers
 * never load the effects code: only a phone that turned an effect on has an entry.
 */
export type StreamFx = {
  /** An effect is on: the stream's video track is the effects picture, not the camera. */
  active(): boolean;
  /** The camera's own track (behind the effects). */
  raw(): MediaStreamTrack | null;
  /** Opens another camera behind the effects; the picture sent stays the same track. */
  switchTo(to: Facing, maxHeight: 720 | 1080, put?: (t: MediaStreamTrack) => Promise<void>): Promise<Facing | null>;
  stop(): void;
};
export const streamFx = new WeakMap<MediaStream, StreamFx>();

/**
 * Changes the camera of a stream that is already showing (front to back, or the same one again
 * after the phone took it away). `put` hands the new picture to whoever is sending it.
 * Answers which camera the stream ends up with, or null when no camera could be opened at all.
 */
export async function switchCamera(stream: MediaStream, to: Facing, maxHeight: 720 | 1080, put?: (t: MediaStreamTrack) => Promise<void>): Promise<Facing | null> {
  const fx = streamFx.get(stream);
  if (fx?.active()) return fx.switchTo(to, maxHeight, put);
  const old = stream.getVideoTracks()[0];
  const other: Facing = to === "user" ? "environment" : "user";
  const open = (f: Facing) => openCamera(f, maxHeight, false).then((s) => s.getVideoTracks()[0] ?? null, () => null);
  let got: Facing = to;
  let next = await open(to);
  if (!next) {
    // Many Android phones cannot open a second camera while the first is on: free it, then ask again.
    old?.stop();
    next = await open(to);
    if (!next) {
      // Still no: back to the camera we had rather than a black picture.
      got = other;
      next = await open(other);
    }
  }
  if (!next) return null;
  try {
    await put?.(next);
  } catch {
    /* the connection is being rebuilt: the stream below is what it will send */
  }
  if (old) {
    stream.removeTrack(old);
    old.stop();
  }
  stream.addTrack(next);
  return got;
}

/** A new microphone for a stream whose microphone the phone took away (a phone call, another app). */
export async function reopenMicrophone(stream: MediaStream, put?: (t: MediaStreamTrack) => Promise<void>): Promise<boolean> {
  const next = await navigator.mediaDevices
    .getUserMedia({ audio: { echoCancellation: { ideal: true }, noiseSuppression: { ideal: true }, autoGainControl: { ideal: true }, channelCount: { ideal: 1 } } })
    .then((s) => s.getAudioTracks()[0] ?? null, () => null);
  if (!next) return false;
  const old = stream.getAudioTracks()[0];
  next.enabled = old ? old.enabled : true;
  try {
    await put?.(next);
  } catch {
    /* as above */
  }
  if (old) {
    stream.removeTrack(old);
    old.stop();
  }
  stream.addTrack(next);
  return true;
}

/**
 * Waits until the phone has listed the network paths it can be reached on, at most `ms`:
 * Cloudflare wants them inside the description we send (it does not take them one by one).
 */
function gathered(pc: RTCPeerConnection, ms = 1500): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const timer = window.setTimeout(done, ms);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

// ---------------------------------------------------------------------------
// Publisher
// ---------------------------------------------------------------------------

export type SendResult<T> = ({ ok: true; answer: Sdp } & T) | { ok: false; error: LiveError };
export type Send<T> = (offer: Sdp, tracks: { mid: string; kind: "video" | "audio" }[]) => Promise<SendResult<T>>;

/** A phone on screen: sends its camera and microphone to Cloudflare. */
export class Publisher {
  pc: RTCPeerConnection | null = null;
  private video: RTCRtpTransceiver | null = null;
  private audio: RTCRtpTransceiver | null = null;
  private stopped = false;
  private watch = 0;

  /** Called when the connection to Cloudflare is lost for good (the network changed): time to `restart`. */
  onLost: () => void = () => {};

  constructor(
    readonly stream: MediaStream,
    private opts: { role: "host" | "guest"; maxHeight: 720 | 1080; ice: RTCIceServer[] },
  ) {}

  /**
   * Connects and publishes. `send` hands our offer to the server and brings back Cloudflare's
   * answer. Never throws: anything that goes wrong comes back as { ok: false }.
   */
  async start<T>(send: Send<T>): Promise<SendResult<T>> {
    const failed = { ok: false as const, error: "failed" as LiveError };
    let pc: RTCPeerConnection;
    const tracks: { mid: string; kind: "video" | "audio" }[] = [];
    try {
      pc = new RTCPeerConnection({ iceServers: this.opts.ice, bundlePolicy: "max-bundle" });
      this.pc = pc;
      const v = this.stream.getVideoTracks()[0];
      const a = this.stream.getAudioTracks()[0];
      if (!v && !a) throw new Error("nothing to send");
      if (v) {
        const layers = this.opts.role === "guest" ? LAYERS.guest : this.opts.maxHeight === 720 ? LAYERS.host720 : LAYERS.host1080;
        try {
          this.video = pc.addTransceiver(v, { direction: "sendonly", streams: [this.stream], sendEncodings: layers });
        } catch {
          // A browser without simulcast sends one version.
          this.video = pc.addTransceiver(v, { direction: "sendonly", streams: [this.stream] });
        }
        // Under a weak network, drop a little sharpness before dropping fluidity.
        try { v.contentHint = "motion"; } catch { /* older browsers */ }
      }
      this.audio = a ? pc.addTransceiver(a, { direction: "sendonly", streams: [this.stream] }) : null;
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      if (this.video?.mid) tracks.push({ mid: this.video.mid, kind: "video" });
      if (this.audio?.mid) tracks.push({ mid: this.audio.mid, kind: "audio" });
    } catch {
      this.drop();
      return failed;
    }
    const res = await send({ type: "offer", sdp: pc.localDescription!.sdp }, tracks).catch(() => failed);
    if (!res.ok || this.stopped || this.pc !== pc) {
      pc.close();
      if (this.pc === pc) this.pc = null;
      return res.ok ? failed : res;
    }
    try {
      await pc.setRemoteDescription(res.answer);
    } catch {
      this.drop();
      return failed;
    }
    let lost = 0;
    const gone = () => this.pc === pc && !this.stopped && this.onLost();
    pc.addEventListener("connectionstatechange", () => {
      if (this.pc !== pc || this.stopped) return;
      window.clearTimeout(lost);
      if (pc.connectionState === "connected") window.clearTimeout(this.watch);
      else if (pc.connectionState === "failed") gone();
      // "disconnected" often heals by itself (a tunnel, a lift); only give up after a few seconds.
      else if (pc.connectionState === "disconnected") lost = window.setTimeout(() => pc.connectionState === "disconnected" && gone(), 6000);
    });
    // A connection that never comes up (a network that lets the request through but not the video) is lost too.
    window.clearTimeout(this.watch);
    this.watch = window.setTimeout(() => pc.connectionState !== "connected" && gone(), 20_000);
    return res;
  }

  private drop() {
    window.clearTimeout(this.watch);
    this.pc?.close();
    this.pc = null;
    this.video = null;
    this.audio = null;
  }

  /** After the network changed under us (Wi-Fi to mobile data): a fresh connection, same camera. */
  async restart<T>(send: Send<T>): Promise<SendResult<T>> {
    this.drop();
    if (this.stopped) return { ok: false, error: "failed" };
    return this.start(send);
  }

  /** Hands a new camera picture (front or back) or a new microphone to the connection. */
  putVideo = async (next: MediaStreamTrack) => {
    try { next.contentHint = "motion"; } catch { /* older browsers */ }
    await this.video?.sender.replaceTrack(next);
  };
  putAudio = async (next: MediaStreamTrack) => {
    await this.audio?.sender.replaceTrack(next);
  };

  mute(on: boolean) {
    this.stream.getAudioTracks().forEach((t) => (t.enabled = !on));
  }

  stop() {
    this.stopped = true;
    this.drop();
    streamFx.get(this.stream)?.stop();
    this.stream.getTracks().forEach((t) => t.stop());
  }
}

// ---------------------------------------------------------------------------
// Receiver
// ---------------------------------------------------------------------------

export type Reception = "connecting" | "playing" | "ended" | "blocked" | "failed";

/**
 * Receives everyone on screen. One connection, updated when someone joins or leaves the screen.
 *
 * Built to keep the picture: an answer the server could not give (no network for a moment, the
 * server busy) never throws away a connection that is playing, it only means "ask again a little
 * later". The connection is rebuilt from scratch only when it is really gone.
 */
export class Receiver {
  private pc: RTCPeerConnection | null = null;
  private session: { id: string; ticket: string } | null = null;
  private have: Incoming[] = [];
  private streams = new Map<string, MediaStream>();
  private chain: Promise<void> = Promise.resolve();
  private queued = false;
  private closed = false;
  /** Goes up each time the connection is rebuilt: an answer that belongs to an older one is ignored. */
  private gen = 0;
  private tries = 0;
  private soft = 0;
  private owed = 0;
  private beat = 0;
  private again = 0;
  private nudged = 0;
  private watch = 0;
  private vid = visitId();

  constructor(
    private liveId: string,
    private h: { onStreams: (s: Map<string, MediaStream>) => void; onState: (s: LiveState) => void; onReception: (r: Reception) => void; onScreen: () => boolean },
  ) {}

  /** Brings this phone in line with who is on screen now. Safe to call often: calls are merged and run one at a time. */
  sync(): Promise<void> {
    if (this.queued || this.closed) return this.chain;
    this.queued = true;
    this.chain = this.chain
      .then(() => {
        this.queued = false;
        return this.run();
      })
      .catch(() => this.retry());
    return this.chain;
  }

  /**
   * The same, a random moment later (at most `spread` ms): when the room is told "someone came on
   * screen", a thousand phones must not all ask the server in the same instant.
   */
  nudge(spread: number) {
    if (this.closed || this.nudged) return;
    this.nudged = window.setTimeout(() => {
      this.nudged = 0;
      void this.sync();
    }, Math.random() * spread);
  }

  private playing() {
    return this.pc?.connectionState === "connected";
  }

  private async run() {
    if (this.closed) return;
    const gen = this.gen;
    const res = await liveApi.syncLive(this.liveId, this.session, this.have.map(({ mid, name, rid }) => ({ mid, name, rid })), this.vid, this.h.onScreen());
    if (this.closed || gen !== this.gen) return;
    // No answer, or the server could not do it this time: keep what plays and ask again.
    if (!res || (!res.ok && (res.error === "limit" || res.error === "failed" || res.error === "unavailable"))) return this.later();
    if (!res.ok) {
      if (res.error === "ended") return this.h.onReception("ended");
      if (res.error === "blocked") return this.h.onReception("blocked");
      // The session is no longer ours (signed in or out meanwhile): start over.
      return this.retry();
    }
    this.soft = 0;
    this.h.onState(res.state);
    const on = new Set(res.state.stage.map((s) => s.uid));
    this.have = this.have.filter((t) => on.has(t.uid));
    let changed = false;
    for (const uid of Array.from(this.streams.keys())) {
      if (!on.has(uid)) {
        this.streams.delete(uid);
        changed = true;
      }
    }
    for (const p of res.prefer) {
      const t = this.have.find((x) => x.mid === p.mid);
      if (t) t.rid = p.rid;
    }
    if (res.sessionId && !this.session) {
      this.session = { id: res.sessionId, ticket: res.ticket };
      this.open(res.ice ?? []);
    }
    if (res.offer && this.pc && this.session) {
      const pc = this.pc;
      const session = this.session;
      // A newer track of the same person replaces the one we had (they reconnected).
      for (const t of res.tracks) this.have = [...this.have.filter((x) => !(x.uid === t.uid && x.kind === t.kind)), t];
      await pc.setRemoteDescription(res.offer);
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      const ok = await liveApi.answerLive(this.liveId, session.id, session.ticket, { type: "answer", sdp: pc.localDescription!.sdp }, this.vid);
      if (this.closed || gen !== this.gen) return;
      // Cloudflare did not get our answer: this connection cannot be continued.
      if (!ok?.ok) return this.retry();
    } else if (!res.sessionId && !res.state.stage.some((s) => this.streams.has(s.uid))) {
      // Nobody to receive (the streamer alone on screen): nothing to wait for.
      this.h.onReception("playing");
    }
    if (changed) this.h.onStreams(new Map(this.streams));
    // Someone's picture could not be handed over yet (their phone was just connecting): ask again shortly.
    if (res.owed > 0 && this.owed < 6) this.soon(1200 * ++this.owed);
    else if (!res.owed) this.owed = 0;
  }

  private soon(ms: number) {
    window.clearTimeout(this.again);
    this.again = window.setTimeout(() => void this.sync(), ms);
  }

  /** The server gave no usable answer. A picture that plays is kept; otherwise it counts as a failed try. */
  private later() {
    this.soft++;
    // (Someone on screen with nobody else to receive has no connection to rebuild either.)
    if (this.playing() || (!this.session && this.h.onScreen())) return this.soon(Math.min(2000 * this.soft, 10_000));
    this.retry();
  }

  private open(ice: RTCIceServer[]) {
    const pc = new RTCPeerConnection({ iceServers: ice, bundlePolicy: "max-bundle" });
    this.pc = pc;
    pc.ontrack = (e) => {
      const t = this.have.find((x) => x.mid === e.transceiver.mid);
      if (!t || this.pc !== pc) return;
      const stream = this.streams.get(t.uid) ?? new MediaStream();
      stream.getTracks().filter((x) => x.kind === e.track.kind).forEach((x) => stream.removeTrack(x));
      stream.addTrack(e.track);
      this.streams.set(t.uid, stream);
      this.h.onStreams(new Map(this.streams));
    };
    let lost = 0;
    pc.addEventListener("connectionstatechange", () => {
      if (this.closed || this.pc !== pc) return;
      window.clearTimeout(lost);
      if (pc.connectionState === "connected") {
        window.clearTimeout(this.watch);
        this.tries = 0;
        this.h.onReception("playing");
      } else if (pc.connectionState === "failed") this.retry();
      else if (pc.connectionState === "disconnected") lost = window.setTimeout(() => this.pc === pc && pc.connectionState === "disconnected" && this.retry(), 6000);
    });
    // A connection that never comes up is rebuilt, not waited for.
    window.clearTimeout(this.watch);
    this.watch = window.setTimeout(() => this.pc === pc && pc.connectionState !== "connected" && this.retry(), 20_000);
    const beat = () => {
      if (this.session && this.pc === pc && pc.connectionState === "connected") void liveApi.watchBeat(this.liveId, this.session.id, this.session.ticket, this.vid);
    };
    window.clearInterval(this.beat);
    this.beat = window.setInterval(beat, 30_000);
    // Counted as a viewer from the first seconds, not only after the first 30.
    window.setTimeout(beat, 3000);
  }

  /** Drops the connection and builds a new one, a little later each time; gives up after eight tries. */
  private retry() {
    this.gen++;
    window.clearTimeout(this.watch);
    window.clearInterval(this.beat);
    this.pc?.close();
    this.pc = null;
    this.session = null;
    this.have = [];
    this.owed = 0;
    if (this.streams.size) {
      this.streams.clear();
      this.h.onStreams(new Map());
    }
    if (this.closed) return;
    if (++this.tries > 8) return this.h.onReception("failed");
    this.h.onReception("connecting");
    this.soon(Math.min(1000 * this.tries, 6000));
  }

  /** Tries again from scratch after "failed" (the viewer tapped "Réessayer", or the network came back). */
  restart() {
    if (this.closed) return;
    this.tries = 0;
    this.soft = 0;
    this.h.onReception("connecting");
    void this.sync();
  }

  stop() {
    this.closed = true;
    this.gen++;
    window.clearInterval(this.beat);
    window.clearTimeout(this.again);
    window.clearTimeout(this.nudged);
    window.clearTimeout(this.watch);
    this.pc?.close();
    this.pc = null;
  }
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

/** What the server tells a room when something changes: on air or not, viewers, who is on screen (a number that goes up). */
export type RoomNews = { s: "live" | "ended"; n: number; v: number; i?: string; x?: string; by?: string };

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/**
 * The room's channel. Anyone can send on it, so everything that matters arrives signed by the
 * server and is checked here; only reactions (anonymous emoji) are taken as they come.
 */
export class Signals {
  private ch: Channel;
  private key: Promise<CryptoKey | null>;
  private lastNews = 0;
  private lastReact = 0;
  joined = false;
  /** When the server was last heard in this room (it speaks at least every 15 s while the live is on). */
  heardAt = Date.now();

  constructor(
    private liveId: string,
    jwk: Jwk | null,
    private h: { onComment: (c: LiveComment) => void; onUncomment: (id: number) => void; onNews: (n: RoomNews) => void; onReact: (emoji: string) => void; /** The channel came back after being away: something may have been missed. */ onBack: () => void },
  ) {
    this.key = jwk && crypto.subtle ? crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]).catch(() => null) : Promise.resolve(null);
    this.ch = supabaseBrowser().channel(`live-${liveId}`, { config: { broadcast: { self: false, ack: false } } });
    this.ch.on("broadcast", { event: "s" }, ({ payload }: { payload: { b?: unknown; s?: unknown } }) => void this.signed(payload));
    this.ch.on("broadcast", { event: "react" }, ({ payload }: { payload: { e?: unknown } }) => {
      if (typeof payload?.e === "string" && payload.e.length <= 8) this.h.onReact(payload.e);
    });
    let once = false;
    this.ch.subscribe((status: string) => {
      const was = this.joined;
      this.joined = status === "SUBSCRIBED";
      if (this.joined && !was) {
        if (once) this.h.onBack();
        once = true;
      }
    });
  }

  private async signed(p: { b?: unknown; s?: unknown }) {
    if (typeof p?.b !== "string" || typeof p?.s !== "string" || p.b.length > 4000) return;
    const key = await this.key;
    if (!key) return;
    try {
      const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64(p.s), new TextEncoder().encode(p.b));
      if (!ok) return;
      const m = JSON.parse(p.b) as { l: string; e: string; t: number; d: Record<string, unknown> };
      if (m.l !== this.liveId) return;
      this.heardAt = Date.now();
      if (m.e === "comment") this.h.onComment(m.d as unknown as LiveComment);
      else if (m.e === "uncomment" && typeof m.d.id === "number") this.h.onUncomment(m.d.id);
      else if (m.e === "state" && m.t >= this.lastNews) {
        // Older news replayed by someone else changes nothing.
        this.lastNews = m.t;
        this.h.onNews(m.d as unknown as RoomNews);
      }
    } catch {
      /* not ours */
    }
  }

  /** Sends a reaction to the room (at most five a second). */
  react(emoji: string) {
    const now = Date.now();
    if (now - this.lastReact < 200) return;
    this.lastReact = now;
    void this.ch.send({ type: "broadcast", event: "react", payload: { e: emoji } });
  }

  leave() {
    void supabaseBrowser().removeChannel(this.ch);
  }
}

/** The streamer's own channel: someone asked to come on screen. The list itself is read from the server. */
export function listenRequests(topic: string, onRequest: () => void) {
  const ch = supabaseBrowser().channel(topic, { config: { broadcast: { self: false, ack: false } } });
  ch.on("broadcast", { event: "request" }, () => onRequest());
  ch.subscribe();
  return () => void supabaseBrowser().removeChannel(ch);
}
