"use client";

import { EffectsEngine, hasEffects, NO_EFFECTS, saveEffects, type EffectsState, type EffectsStatus } from "@/lib/call-effects";
import { openCamera, streamFx, type Facing, type StreamFx } from "@/lib/live-client";

/**
 * Call effects (filters, styles, face effects, backgrounds) on a live's camera: the streamer's and
 * a guest's. Same engine as calls (lib/call-effects.ts), all on the phone, nothing per use.
 *
 * The stream given to the Publisher keeps its identity: with an effect on, its video track is the
 * effects picture and the camera's own track sits behind it; with none, it is the camera again.
 * `put` hands the new picture to the connection (no renegotiation). Turning the camera, or the
 * phone giving the camera back after a phone call, changes only what sits behind the effects.
 */

/** A lives picture is watched full screen: 1280 on the long side (720p), enough and still cool to compute. */
const LIVE_LONG = 1280;

class LiveFx implements StreamFx {
  private cam: MediaStreamTrack | null;
  private engine: EffectsEngine | null = null;
  private state: EffectsState | null = null;
  private listeners = new Set<() => void>();
  status: EffectsStatus = "idle";

  constructor(readonly stream: MediaStream) {
    this.cam = stream.getVideoTracks()[0] ?? null;
  }

  /** Called whenever the picture shown changes (effects on/off, camera changed, status). */
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((f) => f());
  }
  private setStatus = (s: EffectsStatus) => {
    this.status = s;
    this.emit();
  };

  /** The effects picture, while it is what the stream sends. */
  private out: MediaStreamTrack | null = null;
  active() {
    const v = this.stream.getVideoTracks()[0];
    return Boolean(this.out && v === this.out);
  }
  /** With no effect on, the stream's track is the camera (another part of the room may have changed it). */
  private sync() {
    const v = this.stream.getVideoTracks()[0];
    if (v && v !== this.out) this.cam = v;
  }
  raw() {
    this.sync();
    return this.cam;
  }
  current() {
    return this.state;
  }

  private make(): EffectsEngine {
    if (!this.engine || this.engine.failed) {
      const e = new EffectsEngine(LIVE_LONG);
      e.onStatus = this.setStatus;
      // The phone took the graphics memory back: the plain camera goes out again.
      e.onFail = () => {
        if (this.engine === e) this.engine = null;
        void this.swapTo(this.cam, this.put);
      };
      this.engine = e;
    }
    return this.engine;
  }

  private put?: (t: MediaStreamTrack) => Promise<void>;
  private async swapTo(next: MediaStreamTrack | null, put?: (t: MediaStreamTrack) => Promise<void>) {
    const cur = this.stream.getVideoTracks()[0];
    if (!next || cur === next) return;
    try {
      await put?.(next);
    } catch {
      /* the connection is being rebuilt: it will send what the stream holds */
    }
    if (cur) this.stream.removeTrack(cur);
    this.stream.addTrack(next);
    // The effects picture is ours to stop; the camera is not (it may come back on later).
    if (cur && cur === this.out && next !== this.out) {
      cur.stop();
      this.out = null;
    }
    this.emit();
  }

  /** Applies a look. Answers false when the effects could not start on this phone (the camera goes out as it was). */
  async apply(next: EffectsState, put?: (t: MediaStreamTrack) => Promise<void>): Promise<boolean> {
    this.state = next;
    this.put = put;
    saveEffects(next);
    this.sync();
    const cam = this.cam;
    if (!cam || cam.readyState !== "live") return false;
    if (!hasEffects(next)) {
      await this.swapTo(cam, put);
      this.engine?.stop();
      return true;
    }
    const cur = this.stream.getVideoTracks()[0];
    if (this.engine && cur && cur !== cam && cur.readyState === "live") {
      this.engine.update(next); // already running: same track, only the look changes
      this.emit();
      return true;
    }
    try {
      const out = await this.make().start(cam, next);
      this.out = out;
      await this.swapTo(out, put);
      return true;
    } catch (e) {
      console.warn("live effects off", e);
      this.engine?.stop();
      this.setStatus("error");
      await this.swapTo(cam, put);
      return false;
    }
  }

  async photo(f: Blob, put?: (t: MediaStreamTrack) => Promise<void>) {
    await this.make().setPhoto(f);
    return this.apply({ ...(this.state ?? NO_EFFECTS), bg: "photo" }, put);
  }

  /** Back from another app: the hidden player may have been paused. */
  resume() {
    this.engine?.resume();
  }

  async switchTo(to: Facing, maxHeight: 720 | 1080, put?: (t: MediaStreamTrack) => Promise<void>): Promise<Facing | null> {
    if (put) this.put = put;
    this.sync();
    const old = this.cam;
    const other: Facing = to === "user" ? "environment" : "user";
    const open = (f: Facing) => openCamera(f, maxHeight, false).then((s) => s.getVideoTracks()[0] ?? null, () => null);
    let got: Facing = to;
    let next = await open(to);
    if (!next) {
      old?.stop();
      next = await open(to);
      if (!next) {
        got = other;
        next = await open(other);
      }
    }
    if (!next) return null;
    this.cam = next;
    old?.stop();
    if (this.active() && this.engine && this.state && hasEffects(this.state)) {
      try {
        await this.engine.start(next, this.state);
      } catch {
        await this.swapTo(next, this.put);
      }
    } else await this.swapTo(next, this.put);
    this.emit();
    return got;
  }

  stop() {
    this.engine?.stop();
    this.engine = null;
    this.cam?.stop();
    this.listeners.clear();
  }
}

/** The effects of this sent stream, made on first use. */
export function liveFx(stream: MediaStream): LiveFx {
  let fx = streamFx.get(stream) as LiveFx | undefined;
  if (!fx) {
    fx = new LiveFx(stream);
    streamFx.set(stream, fx);
  }
  return fx;
}
export type { LiveFx };
