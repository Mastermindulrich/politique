"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/client";
import { trace } from "@/lib/call-trace";
import { AUDIO_MAX_BITRATE, tuneOpus } from "@/lib/call-sdp";

/**
 * One call between two phones: the WebRTC connection plus its signalling channel.
 *
 * - Signalling: Supabase Realtime broadcast on `call-<callId>`. The call id is a random UUID
 *   known only to the two members, and nothing is stored.
 * - Media: relay-only (iceTransportPolicy "relay"), through Cloudflare TURN. Phones never connect
 *   directly, so neither side learns the other's IP address.
 * - Negotiation: "perfect negotiation" (the callee is the polite side). The caller sets up one audio
 *   and one video slot from the start, so turning the camera on later is a track swap, not a new offer.
 */

export type SigKind = "accept" | "taken" | "decline" | "busy" | "cancel" | "hangup" | "desc" | "cand" | "media" | "react" | "upgrade";

/** A snapshot of how the call is doing, for the signal bars and the "call quality" sheet. */
export type CallStats = { rtt: number | null; lost: number; received: number; outKbps: number | null; inKbps: number | null; width: number | null; height: number | null; fps: number | null; inBytes: number; at: number;
  /** Pictures decoded since the start; left out by older apps. */
  frames?: number | null;
  /** From the apps' engine, for the call's record: what I send, my camera lost or reopened, freezes counted. */
  app?: { outFps?: number; outWidth?: number; camDown?: number; camRestarts?: number; freezes?: number };
};
export type Sig = { k: SigKind; f: string; t?: string; u: string; d?: unknown };

/**
 * HD video (Ulrich, 2026-11-17): 720p at 30 images per second, up to 1080p where the camera and
 * the network allow. The browser still lowers resolution or frame rate on its own when the
 * connection is weak ("balanced"), so a call on poor mobile data keeps going.
 */
export const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 1280, max: 1920 },
  height: { ideal: 720, max: 1080 },
  frameRate: { ideal: 30, max: 30 },
};
const VIDEO_MAX_BITRATE = 2_500_000;
/**
 * Echo cancellation, noise suppression and automatic volume stay on: they are what keeps a call
 * on a phone speaker free of echo and street noise. Mono 48 kHz is what Opus encodes best.
 */
export const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: { ideal: true },
  noiseSuppression: { ideal: true },
  autoGainControl: { ideal: true },
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48000 },
  sampleSize: { ideal: 16 },
};

function describe(d: RTCSessionDescription | null) {
  if (!d) return undefined;
  const j = d.toJSON();
  return { ...j, sdp: j.sdp ? tuneOpus(j.sdp) : j.sdp };
}

export function callsSupported() {
  return typeof window !== "undefined" && typeof RTCPeerConnection !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

export const newDeviceId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

type Handlers = {
  onSignal: (s: Sig) => void;
  onRemoteTrack: (stream: MediaStream) => void;
  onConnection: (state: RTCPeerConnectionState) => void;
};

export class CallSession {
  readonly callId: string;
  readonly deviceId: string;
  readonly userId: string;
  private channel: RealtimeChannel | null = null;
  private pc: RTCPeerConnection | null = null;
  private polite = false;
  private makingOffer = false;
  private restartedAt = 0;
  private ignoreOffer = false;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  /** Our own candidates, kept so they can be sent again if a broadcast was lost. */
  private sentCandidates: RTCIceCandidateInit[] = [];
  private audioTx: RTCRtpTransceiver | null = null;
  private videoTx: RTCRtpTransceiver | null = null;
  private gotCand = 0;
  /** Where signalling goes: the device that answered (caller side) or the caller's device (callee side). */
  peerDevice: string | null = null;
  readonly remote = new MediaStream();
  private h: Handlers;
  private closed = false;

  constructor(callId: string, userId: string, deviceId: string, h: Handlers) {
    this.callId = callId;
    this.userId = userId;
    this.deviceId = deviceId;
    this.h = h;
  }

  /** Joins the call's signalling channel; resolves once messages can be sent. */
  join(): Promise<void> {
    const supabase = supabaseBrowser();
    return new Promise((resolve, reject) => {
      const ch = supabase.channel(`call-${this.callId}`, { config: { broadcast: { self: false, ack: false } } });
      ch.on("broadcast", { event: "sig" }, ({ payload }: { payload: Sig }) => {
        if (!payload || payload.f === this.deviceId) return;
        if (payload.k !== "cand" || !this.gotCand++) trace(this.callId, `rx:${payload.k}`, payload.k === "desc" ? (payload.d as { type?: string })?.type : payload.t && payload.t !== this.deviceId ? "other-device" : undefined);
        if (payload.t && payload.t !== this.deviceId) {
          // Addressed to another of this member's devices; only "taken" matters to us (stop ringing).
          if (payload.k === "taken") this.h.onSignal(payload);
          return;
        }
        if (payload.k === "desc") void this.onDescription(payload.d as RTCSessionDescriptionInit);
        else if (payload.k === "cand") void this.onCandidate(payload.d as RTCIceCandidateInit | null);
        this.h.onSignal(payload);
      });
      const timer = window.setTimeout(() => {
        trace(this.callId, "join:timeout");
        reject(new Error("join-timeout"));
      }, 10_000);
      ch.subscribe((status: string) => {
        trace(this.callId, `join:${status}`);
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

  send(k: SigKind, d?: unknown, to?: string | null) {
    if (!this.channel || this.closed && k !== "hangup") return;
    const payload: Sig = { k, f: this.deviceId, u: this.userId };
    if (to) payload.t = to;
    if (d !== undefined) payload.d = d;
    void this.channel.send({ type: "broadcast", event: "sig", payload });
  }

  /**
   * Opens the relay-only connection. The caller (impolite) adds both media slots and makes the offer;
   * the callee (polite) waits for it and fills the slots the offer creates.
   */
  connect(ice: RTCIceServer[], local: MediaStream, role: "caller" | "callee") {
    this.polite = role === "callee";
    trace(this.callId, "connect", { role, servers: ice.length, urls: ice.flatMap((x) => (Array.isArray(x.urls) ? x.urls : [x.urls])).map((u) => u.replace(/^(turns?):[^:?]+/, "$1")) }, role);
    let pc: RTCPeerConnection;
    try {
      pc = new RTCPeerConnection({ iceServers: ice, iceTransportPolicy: "relay", bundlePolicy: "max-bundle" });
    } catch (e) {
      trace(this.callId, "pc-create-failed", String((e as Error)?.message || e).slice(0, 120));
      throw e;
    }
    this.pc = pc;
    pc.ontrack = (e) => {
      if (!this.remote.getTracks().includes(e.track)) {
        for (const old of this.remote.getTracks().filter((x) => x.kind === e.track.kind)) this.remote.removeTrack(old);
        this.remote.addTrack(e.track);
      }
      this.h.onRemoteTrack(this.remote);
    };
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      if (!this.sentCandidates.length) trace(this.callId, "first-cand", e.candidate.type);
      const c = e.candidate.toJSON();
      this.sentCandidates.push(c);
      this.send("cand", c, this.peerDevice);
    };
    pc.onconnectionstatechange = () => {
      trace(this.callId, `pc:${pc.connectionState}`);
      if (pc.connectionState === "connected") void this.tuneSenders();
      this.h.onConnection(pc.connectionState);
    };
    pc.oniceconnectionstatechange = () => trace(this.callId, `ice:${pc.iceConnectionState}`);
    pc.onicegatheringstatechange = () => trace(this.callId, `gather:${pc.iceGatheringState}`, pc.iceGatheringState === "complete" ? this.sentCandidates.length : undefined);
    pc.onicecandidateerror = (e) => {
      const x = e as RTCPeerConnectionIceErrorEvent;
      trace(this.callId, "ice-error", { code: x.errorCode, text: String(x.errorText || "").slice(0, 80), url: String(x.url || "").replace(/\?.*$/, "") + (String(x.url || "").includes("transport=") ? "?" + String(x.url).split("?")[1] : "") });
    };
    pc.onnegotiationneeded = async () => {
      if (this.polite) return; // only the caller starts offers; the callee answers
      try {
        this.makingOffer = true;
        await pc.setLocalDescription();
        trace(this.callId, "offer-sent");
        this.send("desc", describe(pc.localDescription), this.peerDevice);
      } catch (e) {
        trace(this.callId, "offer-failed", String((e as Error)?.message || e).slice(0, 120));
        console.error("offer failed", e);
      } finally {
        this.makingOffer = false;
      }
    };
    if (role === "caller") {
      const a = local.getAudioTracks()[0] ?? null;
      const v = local.getVideoTracks()[0] ?? null;
      this.audioTx = pc.addTransceiver(a ?? "audio", { direction: "sendrecv", streams: [local] });
      this.videoTx = pc.addTransceiver(v ?? "video", { direction: "sendrecv", streams: [local] });
      void this.tuneSenders();
    }
    this.localForAnswer = local;
  }

  private localForAnswer: MediaStream | null = null;

  /**
   * Sending side: voice first (high priority, up to 96 kb/s), then HD video up to 2.5 Mb/s at
   * 30 images per second. When the network is short, the browser protects the voice.
   */
  private async tuneSenders() {
    await this.tune(this.audioTx?.sender, { maxBitrate: AUDIO_MAX_BITRATE, priority: "high", networkPriority: "high" });
    const track = this.videoTx?.sender.track;
    if (track && "contentHint" in track && !track.contentHint) track.contentHint = "motion";
    await this.tune(this.videoTx?.sender, { maxBitrate: VIDEO_MAX_BITRATE, maxFramerate: 30, scaleResolutionDownBy: 1, priority: "medium", networkPriority: "medium" }, "balanced");
  }

  private async tune(sender: RTCRtpSender | undefined, enc: Record<string, unknown>, degradation?: RTCDegradationPreference) {
    if (!sender) return;
    try {
      const p = sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: RTCDegradationPreference };
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      Object.assign(p.encodings[0], enc);
      if (degradation) p.degradationPreference = degradation;
      await sender.setParameters(p);
    } catch {
      // Some browsers refuse a field or refuse before negotiation: retry with the bitrate only.
      try {
        const p = sender.getParameters();
        if (!p.encodings || !p.encodings.length) return;
        p.encodings[0].maxBitrate = enc.maxBitrate as number;
        await sender.setParameters(p);
      } catch {
        // the browser's own limits apply then
      }
    }
  }

  private async onDescription(desc: RTCSessionDescriptionInit) {
    const pc = this.pc;
    if (!pc || !desc) return;
    try {
      const collision = desc.type === "offer" && (this.makingOffer || pc.signalingState !== "stable");
      this.ignoreOffer = !this.polite && collision;
      if (this.ignoreOffer) return trace(this.callId, "offer-ignored");
      await pc.setRemoteDescription(desc);
      for (const c of this.pendingCandidates.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (desc.type === "offer") {
        if (this.polite && !this.audioTx) this.fillSlots();
        await pc.setLocalDescription();
        trace(this.callId, "answer-sent");
        this.send("desc", describe(pc.localDescription), this.peerDevice);
        // A repeated offer means the caller may have missed our earlier messages.
        for (const c of this.sentCandidates) this.send("cand", c, this.peerDevice);
      }
    } catch (e) {
      trace(this.callId, "desc-failed", String((e as Error)?.message || e).slice(0, 120));
      console.error("description failed", e);
    }
  }

  /** Callee: put our microphone and camera in the slots the caller's offer created. */
  private fillSlots() {
    const pc = this.pc;
    const local = this.localForAnswer;
    if (!pc || !local) return;
    for (const tx of pc.getTransceivers()) {
      const kind = tx.receiver.track?.kind;
      if (kind === "audio" && !this.audioTx) this.audioTx = tx;
      if (kind === "video" && !this.videoTx) this.videoTx = tx;
    }
    const a = local.getAudioTracks()[0] ?? null;
    const v = local.getVideoTracks()[0] ?? null;
    if (this.audioTx) {
      this.audioTx.direction = "sendrecv";
      void this.audioTx.sender.replaceTrack(a);
      this.audioTx.sender.setStreams?.(local);
    }
    if (this.videoTx) {
      this.videoTx.direction = "sendrecv";
      void this.videoTx.sender.replaceTrack(v);
      this.videoTx.sender.setStreams?.(local);
    }
    void this.tuneSenders();
  }

  private async onCandidate(c: RTCIceCandidateInit | null) {
    const pc = this.pc;
    if (!pc || !c) return;
    if (!pc.remoteDescription) {
      this.pendingCandidates.push(c);
      return;
    }
    try {
      await pc.addIceCandidate(c);
    } catch (e) {
      if (!this.ignoreOffer) console.warn("candidate failed", e);
    }
  }

  /** Round trip, packets and video size, read from the connection (nothing leaves the phone). */
  async stats(): Promise<CallStats | null> {
    const pc = this.pc;
    if (!pc) return null;
    try {
      const r = await pc.getStats();
      const out: CallStats = { rtt: null, lost: 0, received: 0, outKbps: null, inKbps: null, width: null, height: null, fps: null, inBytes: 0, at: Date.now() };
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
            out.frames = typeof x.framesDecoded === "number" ? x.framesDecoded : null;
          }
        }
      });
      return out;
    } catch {
      return null;
    }
  }

  /** Swaps the camera track (on, off or the other camera) without renegotiating. */
  async setVideoTrack(track: MediaStreamTrack | null) {
    if (!this.videoTx) return;
    await this.videoTx.sender.replaceTrack(track);
    void this.tuneSenders();
  }

  /** Swaps the microphone track (a new one after the system took the old one away). */
  async setAudioTrack(track: MediaStreamTrack | null) {
    if (!this.audioTx) return;
    await this.audioTx.sender.replaceTrack(track);
  }

  /**
   * Caller, while still connecting: send our offer and candidates again. Realtime broadcast is
   * "fire and forget", so on a weak mobile network a message can be lost; repeating is harmless.
   */
  resend() {
    const pc = this.pc;
    if (!pc || this.polite || this.closed) return;
    if (pc.signalingState === "have-local-offer" && pc.localDescription) this.send("desc", describe(pc.localDescription), this.peerDevice);
    for (const c of this.sentCandidates) this.send("cand", c, this.peerDevice);
  }

  /** The connection dropped (network change, tunnel...): the caller asks for a fresh path through the relay. */
  restart() {
    if (!this.pc || this.polite) return;
    trace(this.callId, "ice-restart");
    this.restartedAt = Date.now();
    try {
      this.pc.restartIce();
    } catch {
      // older browsers: nothing to do, the call will end on "failed"
    }
  }

  /**
   * Caller, while reconnecting: one restart is not enough (its offer or the answer can be lost, or
   * leave while the network is still gone). Repeats an offer that got no answer, or restarts again
   * every 8 s. Same as the apps' engines.
   */
  rescue() {
    if (!this.pc || this.polite || this.closed || this.makingOffer) return;
    if (this.pc.signalingState === "have-local-offer") this.resend();
    else if (Date.now() - this.restartedAt >= 8000) this.restart();
  }

  /** Leaves this link quietly, keeping my tracks alive (the call is moving to a group call). */
  detach() {
    this.closed = true;
    try {
      this.pc?.close();
    } catch {
      // already closed
    }
    this.pc = null;
    const ch = this.channel;
    this.channel = null;
    if (ch) window.setTimeout(() => void supabaseBrowser().removeChannel(ch), 1500);
  }

  close(sendHangup: boolean) {
    if (sendHangup) this.send("hangup", undefined, null);
    this.closed = true;
    try {
      this.pc?.getSenders().forEach((s) => s.track?.stop());
      this.pc?.close();
    } catch {
      // already closed
    }
    this.pc = null;
    const ch = this.channel;
    this.channel = null;
    // Let the hangup leave before the channel goes.
    if (ch) window.setTimeout(() => void supabaseBrowser().removeChannel(ch), sendHangup ? 400 : 0);
  }
}
