"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/client";
import { tuneOpus } from "@/lib/call-sdp";
import type { Peer } from "@/lib/call-actions";

/**
 * Group calls (up to 8 people): every phone is connected to every other phone ("mesh"), each link
 * relay-only through the same Cloudflare TURN as one-to-one calls, so nobody learns another member's
 * IP address and no media server is needed. Signalling is a Supabase Realtime broadcast channel
 * named after the call's random id; nothing is stored.
 *
 * Joining: a phone says "hello" to everyone; each phone already there answers "hello" to it, and
 * the two open a link. In each pair the phone with the smaller device id makes the offer (the other
 * is the "polite" side of perfect negotiation), so two phones never both offer.
 * Video is shared out between links: the more people, the lower each link's bitrate and size,
 * so a phone's upload stays about the same as in a one-to-one call.
 */

export const GROUP_MAX = 8;
type Kind = "hello" | "bye" | "desc" | "cand" | "media" | "react";
type Msg = { k: Kind; f: string; u: string; t?: string; d?: unknown; p?: Peer };
export type MemberMedia = { mic: boolean; cam: boolean; screen?: boolean };

export type Member = {
  device: string;
  peer: Peer;
  stream: MediaStream;
  media: MemberMedia;
  state: RTCPeerConnectionState;
  /** 0..1, from the received audio: who is talking. */
  level: number;
  /** In the apps' own engine: the picture is native (a data-native-video slot), not `stream`. */
  video?: boolean;
};

/** A member as the app's engine reports it (lib/native-rtc.ts NativeSnapshot.members). */
export type NativeMember = { device: string; peer: Peer; mic: boolean; cam: boolean; state: string; level: number; video: boolean };

type Link = Member & {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pending: RTCIceCandidateInit[];
  sent: RTCIceCandidateInit[];
  audioTx: RTCRtpTransceiver | null;
  videoTx: RTCRtpTransceiver | null;
  failedAt: number | null;
  createdAt: number;
};

type Handlers = {
  onChange: () => void;
  onReact: (e: string, from: Peer) => void;
  /** Another device of mine joined (it answered on another phone). */
  onSelfElsewhere: () => void;
};

const describe = (d: RTCSessionDescription | null) => {
  if (!d) return undefined;
  const j = d.toJSON();
  return { ...j, sdp: j.sdp ? tuneOpus(j.sdp) : j.sdp };
};

export class GroupSession {
  readonly callId: string;
  readonly deviceId: string;
  readonly me: Peer;
  private channel: RealtimeChannel | null = null;
  private links = new Map<string, Link>();
  private ice: RTCIceServer[] = [];
  private local: MediaStream | null = null;
  private media: MemberMedia = { mic: true, cam: false };
  private started = false;
  private closed = false;
  /** Set once the app's engine runs this call: its members show here, this page sends nothing. */
  private nativeMembers: Member[] | null = null;
  private timers: number[] = [];
  private h: Handlers;

  constructor(callId: string, me: Peer, deviceId: string, h: Handlers) {
    this.callId = callId;
    this.me = me;
    this.deviceId = deviceId;
    this.h = h;
  }

  /** The app took the call over (call-provider goNativeGroup): the page only listens for my other phone. */
  goNative() {
    this.started = false;
    this.nativeMembers = [];
  }

  get native() {
    return this.nativeMembers !== null;
  }

  /** The app's engine changed (someone joined, left, talks, turned the camera on). */
  setNativeMembers(list: NativeMember[]) {
    if (!this.nativeMembers) return;
    const none = new MediaStream();
    this.nativeMembers = list.map((m) => ({
      device: m.device,
      peer: m.peer,
      stream: none,
      media: { mic: m.mic, cam: m.cam },
      state: (m.state || "new") as RTCPeerConnectionState,
      level: m.level || 0,
      video: m.video,
    }));
    this.h.onChange();
  }

  members(): Member[] {
    if (this.nativeMembers) return this.nativeMembers.slice();
    return [...this.links.values()].map(({ device, peer, stream, media, state, level }) => ({ device, peer, stream, media, state, level }));
  }

  connectedCount() {
    if (this.nativeMembers) return this.nativeMembers.filter((m) => m.state === "connected").length;
    return [...this.links.values()].filter((l) => l.state === "connected").length;
  }

  /** Joins the signalling channel (before answering, so "someone answered on my other phone" is heard). */
  join(): Promise<void> {
    const supabase = supabaseBrowser();
    return new Promise((resolve, reject) => {
      const ch = supabase.channel(`gcall-${this.callId}`, { config: { broadcast: { self: false, ack: false } } });
      ch.on("broadcast", { event: "g" }, ({ payload }: { payload: Msg }) => this.receive(payload));
      const timer = window.setTimeout(() => reject(new Error("join-timeout")), 10_000);
      ch.subscribe((status: string) => {
        if (status === "SUBSCRIBED") {
          window.clearTimeout(timer);
          resolve();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          window.clearTimeout(timer);
          reject(new Error(status));
        }
      });
      this.channel = ch;
    });
  }

  private send(k: Kind, d?: unknown, to?: string) {
    if (!this.channel) return;
    const m: Msg = { k, f: this.deviceId, u: this.me.id };
    if (to) m.t = to;
    if (d !== undefined) m.d = d;
    if (k === "hello" || k === "desc") m.p = this.me;
    void this.channel.send({ type: "broadcast", event: "g", payload: m });
  }

  /** Enters the call with my microphone (and camera): everyone already there links up with me. */
  start(ice: RTCIceServer[], local: MediaStream, media: MemberMedia) {
    this.ice = ice;
    this.local = local;
    this.media = media;
    this.started = true;
    this.send("hello", media);
    // Broadcasts can be lost on a weak network: say hello again a few times, and repeat pending offers.
    let n = 0;
    const id = window.setInterval(() => {
      if (this.closed) return;
      if (n++ < 6) this.send("hello", this.media);
      for (const l of this.links.values()) {
        if (l.state === "connected") continue;
        if (!l.polite && l.pc.signalingState === "have-local-offer" && l.pc.localDescription) this.send("desc", describe(l.pc.localDescription), l.device);
        for (const c of l.sent) this.send("cand", c, l.device);
      }
      this.dropDead();
    }, 3000);
    this.timers.push(id);
    const levels = window.setInterval(() => void this.readLevels(), 600);
    this.timers.push(levels);
  }

  private receive(m: Msg) {
    if (!m || m.f === this.deviceId || this.closed) return;
    if (m.t && m.t !== this.deviceId) return;
    if (m.u === this.me.id) {
      // My own other phone: if it joined, this one stops ringing.
      if (m.k === "hello") this.h.onSelfElsewhere();
      return;
    }
    if (!this.started) return;
    switch (m.k) {
      case "hello": {
        const fresh = !this.links.has(m.f);
        const l = this.link(m.f, m.p);
        if (l && m.d) l.media = m.d as MemberMedia;
        // Answer a broadcast hello so the newcomer learns about me too.
        if (fresh && !m.t) this.send("hello", this.media, m.f);
        this.h.onChange();
        break;
      }
      case "bye":
        this.drop(m.f);
        break;
      case "desc":
        void this.onDesc(m.f, m.d as RTCSessionDescriptionInit, m.p);
        break;
      case "cand":
        void this.onCand(m.f, m.d as RTCIceCandidateInit);
        break;
      case "media": {
        const l = this.links.get(m.f);
        if (l) {
          l.media = m.d as MemberMedia;
          this.h.onChange();
        }
        break;
      }
      case "react": {
        const l = this.links.get(m.f);
        const e = String((m.d as { e?: unknown })?.e ?? "").slice(0, 16);
        if (l && e) this.h.onReact(e, l.peer);
        break;
      }
    }
  }

  private link(device: string, peer?: Peer): Link | null {
    const have = this.links.get(device);
    if (have) {
      if (peer) have.peer = peer;
      return have;
    }
    if (!peer || !this.local) return null;
    if (this.links.size >= GROUP_MAX - 1) return null;
    const pc = new RTCPeerConnection({ iceServers: this.ice, iceTransportPolicy: "relay", bundlePolicy: "max-bundle" });
    const l: Link = {
      device, peer, pc, stream: new MediaStream(), media: { mic: true, cam: false }, state: "new", level: 0,
      polite: this.deviceId > device, makingOffer: false, ignoreOffer: false, pending: [], sent: [], audioTx: null, videoTx: null, failedAt: null, createdAt: Date.now(),
    };
    this.links.set(device, l);
    pc.ontrack = (e) => {
      for (const old of l.stream.getTracks().filter((x) => x.kind === e.track.kind && x !== e.track)) l.stream.removeTrack(old);
      if (!l.stream.getTracks().includes(e.track)) l.stream.addTrack(e.track);
      // A fresh stream object makes every <video> showing it pick up the change.
      l.stream = new MediaStream(l.stream.getTracks());
      this.h.onChange();
    };
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.toJSON();
      l.sent.push(c);
      this.send("cand", c, device);
    };
    pc.onconnectionstatechange = () => {
      l.state = pc.connectionState;
      if (l.state === "connected") {
        l.failedAt = null;
        void this.tuneAll();
      } else if (l.state === "failed" || l.state === "disconnected") {
        l.failedAt ??= Date.now();
        if (!l.polite) try { pc.restartIce(); } catch { /* old browser */ }
      }
      this.h.onChange();
    };
    pc.onnegotiationneeded = async () => {
      if (l.polite) return;
      try {
        l.makingOffer = true;
        await pc.setLocalDescription();
        this.send("desc", describe(pc.localDescription), device);
      } catch (e) {
        console.warn("group offer failed", e);
      } finally {
        l.makingOffer = false;
      }
    };
    if (!l.polite) {
      const a = this.local.getAudioTracks()[0] ?? null;
      const v = this.local.getVideoTracks()[0] ?? null;
      l.audioTx = pc.addTransceiver(a ?? "audio", { direction: "sendrecv", streams: [this.local] });
      l.videoTx = pc.addTransceiver(v ?? "video", { direction: "sendrecv", streams: [this.local] });
    }
    this.h.onChange();
    return l;
  }

  private async onDesc(device: string, desc: RTCSessionDescriptionInit, peer?: Peer) {
    const l = this.link(device, peer);
    if (!l || !desc) return;
    const pc = l.pc;
    try {
      const collision = desc.type === "offer" && (l.makingOffer || pc.signalingState !== "stable");
      l.ignoreOffer = !l.polite && collision;
      if (l.ignoreOffer) return;
      await pc.setRemoteDescription(desc);
      for (const c of l.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (desc.type === "offer") {
        if (!l.audioTx) this.fill(l);
        await pc.setLocalDescription();
        this.send("desc", describe(pc.localDescription), device);
        for (const c of l.sent) this.send("cand", c, device);
      }
    } catch (e) {
      console.warn("group description failed", e);
    }
  }

  /** Polite side: put my microphone and camera in the slots the offer created. */
  private fill(l: Link) {
    const local = this.local;
    if (!local) return;
    for (const tx of l.pc.getTransceivers()) {
      const kind = tx.receiver.track?.kind;
      if (kind === "audio" && !l.audioTx) l.audioTx = tx;
      if (kind === "video" && !l.videoTx) l.videoTx = tx;
    }
    for (const [tx, track] of [[l.audioTx, local.getAudioTracks()[0] ?? null], [l.videoTx, local.getVideoTracks()[0] ?? null]] as const) {
      if (!tx) continue;
      tx.direction = "sendrecv";
      void tx.sender.replaceTrack(track);
      tx.sender.setStreams?.(local);
    }
  }

  private async onCand(device: string, c: RTCIceCandidateInit) {
    const l = this.links.get(device);
    if (!l || !c) {
      return;
    }
    if (!l.pc.remoteDescription) {
      l.pending.push(c);
      return;
    }
    await l.pc.addIceCandidate(c).catch(() => {});
  }

  /** Shares the upload between links: 2.5 Mb/s for one other person, less (and smaller) for more. */
  private async tuneAll() {
    const n = Math.max(1, this.links.size);
    const video = Math.max(300_000, Math.min(2_500_000, Math.round(2_600_000 / n)));
    const scale = n >= 4 ? 2 : n >= 2 ? 1.5 : 1;
    for (const l of this.links.values()) {
      await tune(l.audioTx?.sender, { maxBitrate: 64_000, priority: "high", networkPriority: "high" });
      await tune(l.videoTx?.sender, { maxBitrate: video, maxFramerate: n >= 4 ? 20 : 30, scaleResolutionDownBy: scale, priority: "medium", networkPriority: "medium" });
    }
  }

  setVideoTrack(track: MediaStreamTrack | null) {
    for (const l of this.links.values()) void l.videoTx?.sender.replaceTrack(track);
    void this.tuneAll();
  }

  setAudioTrack(track: MediaStreamTrack | null) {
    for (const l of this.links.values()) void l.audioTx?.sender.replaceTrack(track);
  }

  setMedia(m: MemberMedia) {
    this.media = m;
    if (!this.nativeMembers) this.send("media", m);
  }

  react(e: string) {
    if (!this.nativeMembers) this.send("react", { e });
  }

  async stats() {
    // The worst link decides the bars: that is the person most likely to freeze.
    let worst: Awaited<ReturnType<typeof readStats>> = null;
    for (const l of this.links.values()) {
      const s = await readStats(l.pc);
      if (s && (!worst || (s.rtt ?? 0) > (worst.rtt ?? 0))) worst = s;
    }
    return worst;
  }

  private async readLevels() {
    let changed = false;
    for (const l of this.links.values()) {
      try {
        const r = await l.pc.getStats();
        let level = 0;
        r.forEach((x: Record<string, unknown>) => {
          if (x.type === "inbound-rtp" && x.kind === "audio" && typeof x.audioLevel === "number") level = x.audioLevel;
        });
        const speaking = level > 0.04;
        if (speaking !== l.level > 0.04) changed = true;
        l.level = level;
      } catch {
        // closed
      }
    }
    if (changed) this.h.onChange();
  }

  private dropDead() {
    for (const l of [...this.links.values()]) {
      if (l.failedAt && Date.now() - l.failedAt > 20_000) this.drop(l.device);
      // Never connected within 40 s: they left (or lost the network) without a goodbye.
      else if (l.state !== "connected" && !l.failedAt && Date.now() - l.createdAt > 40_000) this.drop(l.device);
    }
  }

  private drop(device: string) {
    const l = this.links.get(device);
    if (!l) return;
    try {
      l.pc.close();
    } catch {
      // closed
    }
    this.links.delete(device);
    void this.tuneAll();
    this.h.onChange();
  }

  close() {
    if (this.closed) return;
    // In the app, the engine says goodbye itself (this page's link was never used).
    if (!this.nativeMembers) this.send("bye");
    this.closed = true;
    this.timers.forEach((id) => window.clearInterval(id));
    for (const l of this.links.values()) {
      try {
        l.pc.close();
      } catch {
        // closed
      }
    }
    this.links.clear();
    const ch = this.channel;
    this.channel = null;
    if (ch) window.setTimeout(() => void supabaseBrowser().removeChannel(ch), 400);
  }
}

async function tune(sender: RTCRtpSender | undefined, enc: Record<string, unknown>) {
  if (!sender) return;
  try {
    const p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) p.encodings = [{}];
    Object.assign(p.encodings[0], enc);
    await sender.setParameters(p);
  } catch {
    try {
      const p = sender.getParameters();
      if (!p.encodings?.length) return;
      p.encodings[0].maxBitrate = enc.maxBitrate as number;
      await sender.setParameters(p);
    } catch {
      // the browser's own limits apply
    }
  }
}

async function readStats(pc: RTCPeerConnection) {
  try {
    const r = await pc.getStats();
    const out = { rtt: null as number | null, lost: 0, received: 0, outKbps: null as number | null, inKbps: null as number | null, width: null as number | null, height: null as number | null, fps: null as number | null, inBytes: 0, at: Date.now() };
    r.forEach((x: Record<string, unknown>) => {
      if (x.type === "candidate-pair" && x.state === "succeeded" && (x.nominated || x.selected)) {
        if (typeof x.currentRoundTripTime === "number") out.rtt = Math.round(x.currentRoundTripTime * 1000);
        if (typeof x.availableOutgoingBitrate === "number") out.outKbps = Math.round(x.availableOutgoingBitrate / 1000);
      } else if (x.type === "inbound-rtp") {
        out.lost += Number(x.packetsLost) || 0;
        out.received += Number(x.packetsReceived) || 0;
        out.inBytes += Number(x.bytesReceived) || 0;
        if (x.kind === "video") {
          out.width = (x.frameWidth as number) ?? null;
          out.height = (x.frameHeight as number) ?? null;
          out.fps = typeof x.framesPerSecond === "number" ? Math.round(x.framesPerSecond) : null;
        }
      }
    });
    return out;
  } catch {
    return null;
  }
}
