"use client";

import type { Facing, Send, SendResult } from "./live-client";
import type { LiveError } from "./live-server";
import { nativeLivePlugin, type NativeLiveSnapshot, type RtcPlugin } from "./native-rtc";

/**
 * The app's own live publisher (NativeLive in mobile/ios and mobile/android, plugin PolitiqueRTC).
 *
 * Same job and same shape as `Publisher` in lib/live-client.ts, so the go-live screen and the live
 * room use either: the page still talks to the server (offer, answer, beats, guests), but the
 * camera, the microphone and the connection to Cloudflare live in the app. A page that reloads, a
 * heavy photo or a WebKit crash no longer cuts the live: the camera keeps sending, and the page
 * finds its live again with `NativePublisher.resume()` (the tag stored with the offer says which).
 *
 * The picture is drawn by the app under the see-through page, in the [data-native-video="local"]
 * slot (useNativeSlots). Effects are drawn by the app too (lib/native-effects.ts).
 *
 * Off switch: NEXT_PUBLIC_NATIVE_LIVES=off (or NEXT_PUBLIC_NATIVE_CALLS=off).
 */

/** What the page keeps with the app to find its live after a reload. */
export type LiveTag = { liveId: string; postId: string; topic: string; key: string; title: string; maxHeight: 720 | 1080 };

type Opts = { role: "host" | "guest"; maxHeight: 720 | 1080; ice: RTCIceServer[] };

const failed = { ok: false as const, error: "failed" as LiveError };

export class NativePublisher {
  readonly native = true as const;
  /** Nothing in the page: kept so code written for `Publisher` reads the same. */
  readonly stream: MediaStream = new MediaStream();
  /** The connection to Cloudflare is lost for good (the network changed): time to `restart`. */
  onLost: () => void = () => {};
  /** The app ended it itself (Android's "End live" in the notification). */
  onStopped: () => void = () => {};
  facing: Facing;
  private stopped = false;
  private unlisten: (() => void) | null = null;
  private tag: LiveTag | null = null;

  private constructor(
    private p: RtcPlugin,
    private opts: Opts,
    facing: Facing,
  ) {
    this.facing = facing;
    const h = p.addListener("live", ((d: { state?: string }) => {
      if (this.stopped) return;
      if (d.state === "lost") this.onLost();
      else if (d.state === "stopped") {
        this.stopped = true;
        this.onStopped();
      }
    }) as (d: never) => void);
    this.unlisten = () => void h.then((x) => x.remove()).catch(() => {});
  }

  /** Camera and microphone on in the app. Null when the app cannot (the web Publisher is used). */
  static async open(o: Opts & { facing: Facing; mic: boolean; title?: string }): Promise<NativePublisher | null> {
    const box = await nativeLivePlugin();
    if (!box) return null;
    const { p } = box;
    try {
      const s = await p.liveOpen({ facing: o.facing, maxHeight: o.maxHeight, mic: o.mic, title: o.title });
      return new NativePublisher(p, { role: o.role, maxHeight: o.maxHeight, ice: o.ice }, s.facing ?? o.facing);
    } catch {
      return null;
    }
  }

  /** The live this app is still sending (the page was reloaded), or null. */
  static async resume(): Promise<{ publisher: NativePublisher; snapshot: NativeLiveSnapshot; tag: LiveTag | null } | null> {
    const box = await nativeLivePlugin();
    if (!box) return null;
    const { p } = box;
    const s = await p.liveCurrent().catch(() => null);
    if (!s?.open) return null;
    const tag = readTag(s.tag);
    const maxHeight = s.maxHeight === 1080 ? 1080 : 720;
    const pub = new NativePublisher(p, { role: s.role === "guest" ? "guest" : "host", maxHeight, ice: [] }, s.facing ?? "user");
    pub.tag = tag;
    return { publisher: pub, snapshot: s, tag };
  }

  /** The ICE servers for the next `start` (a resumed publisher has none until the page asks). */
  setIce(ice: RTCIceServer[]) {
    this.opts = { ...this.opts, ice };
  }

  /** Stored in the app with the answer: what the page needs after a reload. Set it inside `send`. */
  setTag(tag: LiveTag) {
    this.tag = tag;
  }

  /** Same contract as Publisher.start: never throws, anything wrong comes back as { ok: false }. */
  async start<T>(send: Send<T>): Promise<SendResult<T>> {
    if (this.stopped) return failed;
    let offer: { sdp: string; tracks: { mid: string; kind: "video" | "audio" }[] };
    try {
      offer = await this.p.liveOffer({
        ice: this.opts.ice.map((s) => ({ urls: s.urls, username: s.username, credential: s.credential })),
        role: this.opts.role,
      });
    } catch {
      return failed;
    }
    const res = await send({ type: "offer", sdp: offer.sdp }, offer.tracks).catch(() => failed);
    if (!res.ok || this.stopped) return res.ok ? failed : res;
    try {
      // `send` may have set the tag (a new live's id is known once the server answered).
      await this.p.liveAnswer({ sdp: res.answer.sdp, tag: this.tag ?? undefined });
    } catch {
      return failed;
    }
    return res;
  }

  /** After the network changed: a fresh connection, same camera. */
  restart<T>(send: Send<T>): Promise<SendResult<T>> {
    return this.start(send);
  }

  /** Kept for the shape of Publisher: the app's camera is not handed tracks from the page. */
  putVideo = async (_next: MediaStreamTrack) => {};
  putAudio = async (_next: MediaStreamTrack) => {};

  mute(on: boolean) {
    void this.p.liveMic({ on: !on }).catch(() => {});
  }

  /** Front or back camera; resolves with the camera now in use. */
  async flip(to: Facing): Promise<Facing> {
    const r = await this.p.liveCamera({ facing: to }).catch(() => null);
    if (r?.facing) this.facing = r.facing;
    return this.facing;
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.unlisten?.();
    void this.p.liveStop().catch(() => {});
  }
}

function readTag(t: Record<string, unknown> | undefined): LiveTag | null {
  if (!t) return null;
  const s = (k: string) => (typeof t[k] === "string" ? (t[k] as string) : "");
  if (!s("liveId") || !s("topic") || !s("key")) return null;
  return { liveId: s("liveId"), postId: s("postId"), topic: s("topic"), key: s("key"), title: s("title"), maxHeight: t.maxHeight === 1080 ? 1080 : 720 };
}

/** Either camera sender: the page's own (web) or the app's. */
export type AnyPublisher = import("./live-client").Publisher | NativePublisher;

export function isNative(p: AnyPublisher | null | undefined): p is NativePublisher {
  return Boolean(p && (p as NativePublisher).native === true);
}
