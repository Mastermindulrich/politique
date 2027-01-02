/**
 * Notices that the other person's picture stopped, and says when to ask for it again.
 *
 * A video call can lose its picture while the voice and the connection go on: their phone took the
 * camera away, the encoder stopped, a switch of network left the video behind. Nothing in WebRTC
 * reports it: the last picture simply stays. The call screen feeds this watch every 2 s; once nothing
 * has moved for a few seconds it asks the other phone to start its camera again ("stall" in the
 * `media` message, lib/call-session.ts), then again with more effort, and the screen says what is
 * happening instead of showing a still picture as if it were live.
 */

export type WatchBeat = {
  at: number;
  /** A moving picture should be arriving: call connected, their camera on, page on screen. */
  expect: boolean;
  fps: number | null;
  /** Pictures decoded since the start (apps from January 2027 on, and browsers). */
  frames?: number | null;
  /** Everything received so far, voice included. */
  inBytes: number;
  /** A first picture has been decoded (its size is known). */
  width: number | null;
};

export type WatchOut = {
  /** Show that the picture is not live. */
  frozen: boolean;
  /** 1, 2, 3...: ask the other phone for its picture now, harder each time. 0: nothing to do. */
  nudge: number;
};

/** When to ask, in ms without a picture: quick first, then leaving time for each try to work. */
export const NUDGES = [4_000, 10_000, 18_000, 32_000, 52_000];
export const FROZEN_AFTER = 5_000;
/** Beats further apart than this (page asleep) say nothing about the time between them. */
const GAP = 7_000;
/** Above this, a picture must be in there: the voice alone stays under 96 kb/s. */
const VIDEO_KBPS = 160;

export class FreezeWatch {
  private since = 0;
  private asked = 0;
  private last: WatchBeat | null = null;

  beat(b: WatchBeat): WatchOut {
    const p = this.last;
    this.last = b;
    if (!b.expect || !p || !p.expect || b.at - p.at > GAP || b.at <= p.at) return this.fresh(b.at);
    const kbps = ((b.inBytes - p.inBytes) * 8) / (b.at - p.at);
    // WebRTC leaves `fps` out when it is zero, so a missing one says nothing. The count of pictures does:
    // a decoder that gave up (some phones' video chips) goes on receiving data without drawing any.
    // Builds without the count: a size and enough data stand for a picture.
    const counted = typeof b.frames === "number" && typeof p.frames === "number";
    const moving = counted ? b.frames !== p.frames : (b.fps ?? 0) > 0 || (b.fps === null && b.width !== null && kbps > VIDEO_KBPS);
    if (moving) return this.fresh(b.at);
    const still = b.at - this.since;
    let nudge = 0;
    if (this.asked < NUDGES.length && still >= NUDGES[this.asked]) nudge = ++this.asked;
    return { frozen: still >= FROZEN_AFTER, nudge };
  }

  private fresh(at: number): WatchOut {
    this.since = at;
    this.asked = 0;
    return { frozen: false, nudge: 0 };
  }
}

/** What to do with a ring that arrives while this page is in a call, or just out of one. */
export type RingPlan = "ring" | "busy" | "wait" | "yield" | "ignore" | "replace";

/**
 * - just ended (the "call ended" words are still up): it rings. Calling back at once is what people do
 *   after a bad call, and that second call never rang (2027-01-01).
 * - on a call with the same person: they hung up and call again before we heard it. The first ring
 *   waits for that news; a call already looking for its connection gives way.
 * - calling each other at the same moment: one of the two calls is kept, the same one on both phones.
 */
export function planRing(s: { phase: string; peerId: string | null; reconnecting: boolean; group: boolean; viewerId: string; fromId: string; rings: number }): RingPlan {
  if (s.phase === "idle" || s.phase === "ended") return "ring";
  if (s.group || s.peerId !== s.fromId) return "busy";
  if (s.phase === "outgoing") return s.viewerId > s.fromId ? "yield" : "ignore";
  if (s.phase === "incoming") return s.rings > 1 ? "replace" : "wait";
  if (s.reconnecting) return "replace";
  return s.rings > 1 ? "busy" : "wait";
}
