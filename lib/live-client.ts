"use client";

import { answerLive, syncLive, watchBeat, type Incoming, type LiveComment, type LiveError, type LiveState } from "@/lib/live-actions";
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

type SendResult<T> = ({ ok: true; answer: Sdp } & T) | { ok: false; error: LiveError };
type Send<T> = (offer: Sdp, tracks: { mid: string; kind: "video" | "audio" }[]) => Promise<SendResult<T>>;

/** A phone on screen: sends its camera and microphone to Cloudflare. */
export class Publisher {
  pc: RTCPeerConnection | null = null;
  private video: RTCRtpTransceiver | null = null;
  private stopped = false;

  /** Called when the connection to Cloudflare is lost for good (the network changed): time to `restart`. */
  onLost: () => void = () => {};

  constructor(
    readonly stream: MediaStream,
    private opts: { role: "host" | "guest"; maxHeight: 720 | 1080; ice: RTCIceServer[] },
  ) {}

  /** Connects and publishes. `send` hands our offer to the server and brings back Cloudflare's answer. */
  async start<T>(send: Send<T>): Promise<SendResult<T>> {
    const pc = new RTCPeerConnection({ iceServers: this.opts.ice, bundlePolicy: "max-bundle" });
    this.pc = pc;
    const v = this.stream.getVideoTracks()[0];
    const a = this.stream.getAudioTracks()[0];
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
    const audio = a ? pc.addTransceiver(a, { direction: "sendonly", streams: [this.stream] }) : null;
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    const tracks: { mid: string; kind: "video" | "audio" }[] = [];
    if (this.video?.mid) tracks.push({ mid: this.video.mid, kind: "video" });
    if (audio?.mid) tracks.push({ mid: audio.mid, kind: "audio" });
    const res = await send({ type: "offer", sdp: pc.localDescription!.sdp }, tracks).catch(() => ({ ok: false as const, error: "failed" as LiveError }));
    if (!res.ok || this.stopped) {
      pc.close();
      if (this.pc === pc) this.pc = null;
      return res.ok ? { ok: false, error: "failed" } : res;
    }
    await pc.setRemoteDescription(res.answer);
    let lost = 0;
    pc.addEventListener("connectionstatechange", () => {
      if (this.pc !== pc || this.stopped) return;
      window.clearTimeout(lost);
      if (pc.connectionState === "failed") this.onLost();
      // "disconnected" often heals by itself (a tunnel, a lift); only give up after a few seconds.
      else if (pc.connectionState === "disconnected") lost = window.setTimeout(() => this.pc === pc && pc.connectionState === "disconnected" && this.onLost(), 6000);
    });
    return res;
  }

  /** After the network changed under us (Wi-Fi to mobile data): a fresh connection, same camera. */
  async restart<T>(send: Send<T>): Promise<SendResult<T>> {
    this.pc?.close();
    this.pc = null;
    this.video = null;
    return this.start(send);
  }

  /** Front or back camera, without leaving the screen. */
  async swap(next: MediaStreamTrack) {
    const old = this.stream.getVideoTracks()[0];
    await this.video?.sender.replaceTrack(next);
    if (old) {
      this.stream.removeTrack(old);
      old.stop();
    }
    this.stream.addTrack(next);
  }

  mute(on: boolean) {
    this.stream.getAudioTracks().forEach((t) => (t.enabled = !on));
  }
  hide(on: boolean) {
    this.stream.getVideoTracks().forEach((t) => (t.enabled = !on));
  }

  stop() {
    this.stopped = true;
    this.pc?.close();
    this.pc = null;
    this.stream.getTracks().forEach((t) => t.stop());
  }
}

// ---------------------------------------------------------------------------
// Receiver
// ---------------------------------------------------------------------------

export type Reception = "connecting" | "playing" | "ended" | "blocked" | "failed";

/** Receives everyone on screen. One connection, updated when someone joins or leaves the screen. */
export class Receiver {
  private pc: RTCPeerConnection | null = null;
  private session: { id: string; ticket: string } | null = null;
  private have: Incoming[] = [];
  private streams = new Map<string, MediaStream>();
  private chain: Promise<void> = Promise.resolve();
  private queued = false;
  private closed = false;
  private tries = 0;
  private beat = 0;
  private again = 0;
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

  private async run() {
    if (this.closed) return;
    const res = await syncLive(this.liveId, this.session, this.have.map(({ mid, name, rid }) => ({ mid, name, rid })), this.vid, this.h.onScreen());
    if (this.closed) return;
    if (!res.ok) {
      if (res.error === "ended") return this.h.onReception("ended");
      if (res.error === "blocked") return this.h.onReception("blocked");
      // The session is gone on Cloudflare's side or ours: start over.
      return this.retry();
    }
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
      // A newer track of the same person replaces the one we had (they reconnected).
      for (const t of res.tracks) this.have = [...this.have.filter((x) => !(x.uid === t.uid && x.kind === t.kind)), t];
      await pc.setRemoteDescription(res.offer);
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      const ok = await answerLive(this.liveId, this.session.id, this.session.ticket, { type: "answer", sdp: pc.localDescription!.sdp }, this.vid);
      if (!ok.ok) return this.retry();
    } else if (!res.sessionId && !res.state.stage.some((s) => this.streams.has(s.uid))) {
      // Nobody to receive (the streamer alone on screen): nothing to wait for.
      this.h.onReception("playing");
    }
    if (changed) this.h.onStreams(new Map(this.streams));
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
        this.tries = 0;
        this.h.onReception("playing");
      } else if (pc.connectionState === "failed") this.retry();
      else if (pc.connectionState === "disconnected") lost = window.setTimeout(() => this.pc === pc && pc.connectionState === "disconnected" && this.retry(), 6000);
    });
    window.clearInterval(this.beat);
    this.beat = window.setInterval(() => {
      if (this.session && this.pc?.connectionState === "connected") void watchBeat(this.liveId, this.session.id, this.session.ticket, this.vid).catch(() => undefined);
    }, 20_000);
    // Counted as a viewer from the first seconds, not only after the first 20.
    window.setTimeout(() => this.session && this.pc === pc && void watchBeat(this.liveId, this.session.id, this.session.ticket, this.vid).catch(() => undefined), 2500);
  }

  /** Drops the connection and builds a new one, a little later each time; gives up after six tries. */
  private retry() {
    this.pc?.close();
    this.pc = null;
    this.session = null;
    this.have = [];
    if (this.streams.size) {
      this.streams.clear();
      this.h.onStreams(new Map());
    }
    if (this.closed) return;
    if (++this.tries > 6) return this.h.onReception("failed");
    this.h.onReception("connecting");
    window.clearTimeout(this.again);
    this.again = window.setTimeout(() => void this.sync(), Math.min(1000 * this.tries, 5000));
  }

  /** Tries again from scratch after "failed" (the viewer tapped "Réessayer"). */
  restart() {
    this.tries = 0;
    this.h.onReception("connecting");
    void this.sync();
  }

  stop() {
    this.closed = true;
    window.clearInterval(this.beat);
    window.clearTimeout(this.again);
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

  constructor(
    private liveId: string,
    jwk: Jwk | null,
    private h: { onComment: (c: LiveComment) => void; onUncomment: (id: number) => void; onNews: (n: RoomNews) => void; onReact: (emoji: string) => void },
  ) {
    this.key = jwk && crypto.subtle ? crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]).catch(() => null) : Promise.resolve(null);
    this.ch = supabaseBrowser().channel(`live-${liveId}`, { config: { broadcast: { self: false, ack: false } } });
    this.ch.on("broadcast", { event: "s" }, ({ payload }: { payload: { b?: unknown; s?: unknown } }) => void this.signed(payload));
    this.ch.on("broadcast", { event: "react" }, ({ payload }: { payload: { e?: unknown } }) => {
      if (typeof payload?.e === "string" && payload.e.length <= 8) this.h.onReact(payload.e);
    });
    this.ch.subscribe((status: string) => {
      this.joined = status === "SUBSCRIBED";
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
