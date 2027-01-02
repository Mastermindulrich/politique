"use client";

import { onAir } from "@/lib/live-busy";
import { useCallback, useEffect, useRef, useState } from "react";
import { answerIce, callOver, endGroupRing, endRing, groupIce, inviteToCall, reportCallEnd, ringAgain, ringGroupAgain, startCall, startGroupCall, stopMyPhones, stopOtherPhones, type GroupRing, type Peer } from "@/lib/call-actions";
import { GroupSession, GROUP_MAX, type Member } from "@/lib/group-call";
import { callText } from "@/lib/call-i18n";
import { AUDIO_CONSTRAINTS, CallSession, VIDEO_CONSTRAINTS, callsSupported, newDeviceId, type CallStats, type Sig } from "@/lib/call-session";
import { NativeEffects } from "@/lib/native-effects";
import { FreezeWatch, planRing } from "@/lib/call-watch";
import { currentNativeCall, listenNativeCall, nativeHeals, nativeRtc, nativeRtcAvailable, startNativeCall, type NativeSnapshot } from "@/lib/native-rtc";
import { supabaseBrowser } from "@/lib/supabase/client";
import { flushTrace, trace } from "@/lib/call-trace";
import { endNativeCall, endStrayNativeCalls, initNativeCalls, pageRunsCall, rememberNativeCall, takePendingAnswer } from "@/lib/native-call";
import { EffectsEngine, forgetSavedEffects, hasEffects, NO_EFFECTS, type EffectsState, type EffectsStatus } from "@/lib/call-effects";
import { callAudio, startCallAudio, type AudioRoute } from "@/lib/call-audio";
import { androidShell } from "@/lib/android-shell";
import { nativePlatform } from "@/lib/native";
import type { FloatingReaction } from "./call-parts";
import { CallScreen } from "./call-screen";
import { CallContext, useCalls, type CallsCtx } from "./call-context";
import { playHangupTone, setAudioMode, startRingback, startRingtone, unlockAudio } from "./tones";

/**
 * Voice and video calls for the whole app. Mounted once in the app layout, so a call keeps going
 * while the member moves between pages, and an incoming call rings on any page.
 *
 * Ringing: the server broadcasts "ring" on the member's private inbox topic (see lib/calls.ts),
 * plus a push notification for phones where the app is closed. Everything after that happens on the
 * call's own channel (lib/call-session.ts). Nothing is stored.
 */

export type Phase = "idle" | "outgoing" | "incoming" | "connecting" | "active" | "ended";
export type EndReason = "ended" | "declined" | "busy" | "noAnswer" | "failed" | "unavailable" | "blocked" | "notFollowed" | "micDenied" | "noDevice" | "unsupported" | "answeredElsewhere";

export type CallView = {
  phase: Phase;
  peer: Peer | null;
  video: boolean;
  role: "caller" | "callee";
  startedAt: number | null;
  reason: EndReason | null;
  micOn: boolean;
  camOn: boolean;
  facing: "user" | "environment";
  remoteCam: boolean;
  remoteMic: boolean;
  reconnecting: boolean;
  conversationId: string | null;
  /** I am sending my screen instead of my camera (computers). */
  sharing: boolean;
  /** They are sending their screen: shown whole, not cropped. */
  remoteScreen: boolean;
  /** The other person left the app (iPhone stops the camera of a page in the background). */
  remoteAway: boolean;
  /** Their picture stopped arriving although their camera is on; it is being asked for again (lib/call-watch.ts). */
  remoteFrozen: boolean;
  /** A group call: its name (group conversation title) and who is in it. */
  group: GroupView | null;
  /** iPhone and Android apps: the call runs in the app's own engine (lib/native-rtc.ts); the page draws the screen only. */
  native: boolean;
};

export type GroupView = { title: string | null; members: Member[]; invited: Peer[] };

export type CallAudioState = AudioRoute;

type Ring = { call_id: string; conversation_id: string; video: boolean; from: Peer; at: number; group?: GroupRing };

type Ctx = CallsCtx;
export { useCalls };

const RING_TIMEOUT = 45_000;
const RING_EVERY = 4_000;
/** No ring heard for this long: ask the server whether the call is still on. */
const RING_SILENCE = 11_000;
/** An accepted call that has not connected by then never will. */
const CONNECT_TIMEOUT = 35_000;
const IDLE: CallView = { phase: "idle", peer: null, video: false, role: "caller", startedAt: null, reason: null, micOn: true, camOn: false, facing: "user", remoteCam: false, remoteMic: true, reconnecting: false, conversationId: null, sharing: false, remoteScreen: false, remoteAway: false, remoteFrozen: false, group: null, native: false };

function mediaError(e: unknown): EndReason {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "micDenied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "noDevice";
  return "failed";
}

/** The native engine's state, as the call screen's view. */
function fromSnapshot(n: NativeSnapshot, v: CallView): Partial<CallView> {
  const out: Partial<CallView> = {
    video: n.video ?? v.video,
    role: n.role ?? v.role,
    micOn: n.micOn ?? v.micOn,
    camOn: n.camOn ?? v.camOn,
    facing: n.facing ?? v.facing,
    remoteMic: n.remoteMic ?? v.remoteMic,
    remoteCam: n.remoteCam ?? v.remoteCam,
    remoteAway: n.remoteAway ?? v.remoteAway,
    reconnecting: n.phase === "reconnecting",
  };
  if (n.phase === "connecting") out.phase = "connecting";
  if (n.phase === "active" || n.phase === "reconnecting") {
    out.phase = "active";
    out.startedAt = n.startedAt ?? v.startedAt ?? Date.now();
  }
  return out;
}

export function CallProvider({ viewerId, me: selfPeer, inbox, enabled, lang, children }: { viewerId: string; me: Peer; inbox: string; enabled: boolean; lang: "fr" | "en"; children: React.ReactNode }) {
  const [view, setView] = useState<CallView>(IDLE);
  const [supported, setSupported] = useState(false);
  const local = useRef<MediaStream | null>(null);
  const remote = useRef<MediaStream | null>(null);
  const [streams, setStreams] = useState<{ local: MediaStream | null; remote: MediaStream | null }>({ local: null, remote: null });
  const session = useRef<CallSession | null>(null);
  const callRef = useRef<{ id: string; conversationId: string; video: boolean; role: "caller" | "callee"; ice?: RTCIceServer[] } | null>(null);
  // The latest state, readable at once from event handlers (React state lags one render behind).
  const viewRef = useRef(view);
  const apply = useCallback((next: CallView | ((v: CallView) => CallView)) => {
    const v = typeof next === "function" ? next(viewRef.current) : next;
    viewRef.current = v;
    setView(v);
  }, []);
  const deviceId = useRef<string>("");
  const stopSound = useRef<(() => void) | null>(null);
  const timers = useRef<number[]>([]);
  const seen = useRef<Set<string>>(new Set());
  /** Rings heard per call: the first ones may have to wait (planRing). */
  const rings = useRef<Map<string, { n: number; at: number }>>(new Map());
  const wakeRef = useRef<() => void>(() => {});
  const helpTimer = useRef<number | null>(null);
  const helpedAt = useRef(0);
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null);
  const failTimer = useRef<number | null>(null);
  const giveUpTimer = useRef<number | null>(null);
  // Apps: a call answered on the phone's own call screen, picked up as soon as its ring arrives.
  const pendingAnswer = useRef<string | null>(null);
  const acceptRef = useRef<() => void>(() => {});
  const moveToGroupRef = useRef<(gid: string, ice: RTCIceServer[]) => void>(() => {});
  const moveToGroupFn = useRef<(gid: string, ice: RTCIceServer[], invited: Peer[], caller: boolean) => Promise<void>>(async () => {});
  const endRef = useRef<() => void>(() => {});
  // iPhone app: this build has the native call engine, and the current call runs in it.
  const nativeCapable = useRef(false);
  const nativeOn = useRef(false);
  // Effects: the camera's own track, and the engine that turns it into the track we send.
  const rawCam = useRef<MediaStreamTrack | null>(null);
  const screenTrack = useRef<MediaStreamTrack | null>(null);
  const fx = useRef<EffectsEngine | null>(null);
  const [effects, setEffects] = useState<EffectsState>(NO_EFFECTS);
  const effectsRef = useRef<EffectsState>(NO_EFFECTS);
  const [fxStatus, setFxStatus] = useState<EffectsStatus>("idle");
  /** The member's own background photo, for a call that moves between the page and the app. */
  const fxPhoto = useRef<Blob | null>(null);
  /** Calls run by the app: it draws the effects, the page keeps the choice. */
  const natFxRef = useRef<NativeEffects | null>(null);
  const natFx = () =>
    (natFxRef.current ??= new NativeEffects((s, status) => {
      effectsRef.current = s;
      setEffects(s);
      setFxStatus(status);
    }));
  /** The app just took the call: the look picked while it was ringing (or in the call before) goes with it. */
  const carryFx = () => {
    const s = effectsRef.current;
    if (!hasEffects(s)) return;
    natFx().state = NO_EFFECTS;
    void (s.bg === "photo" && fxPhoto.current ? natFx().setPhoto(fxPhoto.current, s) : natFx().apply(s));
  };
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const reactionId = useRef(0);
  const [audio, setAudio] = useState<AudioRoute | null>(null);
  /** What the member chose with the sound button in this call: from then on nothing moves the sound by itself. */
  const soundChoice = useRef<"speaker" | "quiet" | "picker" | null>(null);
  // Group calls: the mesh session, and what the call is about (for ringing and the screen).
  const group = useRef<GroupSession | null>(null);
  const groupInfo = useRef<{ id: string; conversationId: string | null; title: string | null; invited: Peer[]; video: boolean; caller: boolean; ice?: RTCIceServer[] } | null>(null);

  useEffect(() => {
    deviceId.current = newDeviceId();
    setSupported(callsSupported());
    forgetSavedEffects();
    // Phones only allow sound after a tap. Unlock it on the first tap anywhere in the app,
    // so a call that arrives later can actually ring.
    const unlock = () => {
      unlockAudio();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  // iPhone: ring even with the silent switch on (like a phone call), then switch to call audio.
  useEffect(() => {
    setAudioMode(view.phase === "incoming" ? "ring" : view.phase === "idle" ? "auto" : "call");
  }, [view.phase]);

  const patch = useCallback((p: Partial<CallView>) => apply((v) => ({ ...v, ...p })), [apply]);

  const silence = useCallback(() => {
    stopSound.current?.();
    stopSound.current = null;
  }, []);

  const clearTimers = useCallback(() => {
    timers.current.forEach((id) => {
      window.clearTimeout(id);
      window.clearInterval(id);
    });
    timers.current = [];
    for (const t of [failTimer, giveUpTimer]) {
      if (t.current) window.clearTimeout(t.current);
      t.current = null;
    }
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  const every = useCallback((fn: () => void, ms: number) => {
    const id = window.setInterval(fn, ms);
    // Stored with the timeouts; clearTimeout and clearInterval share ids in browsers.
    timers.current.push(id);
  }, []);

  /** Tears everything down and shows why for a moment (or closes at once with no reason). */
  const finish = useCallback((reason: EndReason | null, sendHangup = true, site = "") => {
    const cid = callRef.current?.id ?? session.current?.callId ?? groupInfo.current?.id;
    trace(cid, "finish", { reason, site, phase: viewRef.current.phase });
    // A native call: hang it up in the app (unless the app itself told us it ended).
    if (nativeOn.current) {
      nativeOn.current = false;
      if (site !== "native-ended") nativeRtc.hangup(site || "page");
    }
    if (cid) endNativeCall(cid);
    // A call that became a group call was answered under its first id: that one closes too.
    endStrayNativeCalls(pendingAnswer.current);
    flushTrace(cid);
    // Usage counters only (how long, how it ended); never who was on the call.
    const began = viewRef.current.startedAt;
    if (cid && reason && viewRef.current.phase !== "idle") void reportCallEnd(cid, reason, began ? (Date.now() - began) / 1000 : 0).catch(() => {});
    silence();
    clearTimers();
    session.current?.close(sendHangup);
    session.current = null;
    const gi = groupInfo.current;
    if (group.current) {
      // The one who rang stops the phones of those who never answered once nobody is left.
      const joined = new Set(group.current.members().map((m) => m.peer.id));
      const waiting = gi?.invited.filter((p) => !joined.has(p.id)).map((p) => p.id) ?? [];
      if (gi?.caller && waiting.length && group.current.connectedCount() === 0) void endGroupRing(gi.id, gi.conversationId, waiting).catch(() => {});
      group.current.close();
    }
    group.current = null;
    groupInfo.current = null;
    local.current?.getTracks().forEach((t) => t.stop());
    local.current = null;
    rawCam.current?.stop();
    rawCam.current = null;
    screenTrack.current?.stop();
    screenTrack.current = null;
    fx.current?.stop();
    fx.current?.forgetPhoto();
    fxPhoto.current = null;
    natFxRef.current?.forget();
    // Effects and background last for this call only: the next call starts with the plain camera.
    effectsRef.current = NO_EFFECTS;
    setEffects(NO_EFFECTS);
    setAudio(null);
    soundChoice.current = null;
    remote.current = null;
    setStreams({ local: null, remote: null });
    void wakeLock.current?.release().catch(() => {});
    wakeLock.current = null;
    const wasLive = viewRef.current.phase !== "idle";
    callRef.current = null;
    if (!reason || !wasLive) {
      apply(IDLE);
      return;
    }
    if (reason !== "answeredElsewhere") playHangupTone();
    apply((v) => ({ ...v, phase: "ended", reason, reconnecting: false, remoteFrozen: false }));
    window.setTimeout(() => apply((v) => (v.phase === "ended" ? IDLE : v)), 2200);
  }, [apply, clearTimers, silence]);

  const keepAwake = useCallback(async () => {
    try {
      const nav = navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
      wakeLock.current = (await nav.wakeLock?.request("screen")) ?? null;
    } catch {
      // not supported or refused: the call still works
    }
  }, []);

  async function getMedia(video: boolean, callId?: string) {
    // iPhone: while ringing, the audio session is "playback" (rings through the silent switch),
    // and Safari refuses the microphone in that mode. Switch to call audio first, synchronously,
    // instead of waiting for the effect that follows the phase change.
    setAudioMode("call");
    const constraints = { audio: AUDIO_CONSTRAINTS, video: video ? { ...VIDEO_CONSTRAINTS, facingMode: "user" } : false };
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (e) {
      const name = (e as { name?: string })?.name;
      trace(callId, "media-error", { name, msg: String((e as Error)?.message || "").slice(0, 120) });
      if (name === "NotAllowedError" || name === "NotFoundError") throw e;
      // Some versions still refuse in that mode: let the browser pick the session and try once more.
      setAudioMode("auto");
      s = await navigator.mediaDevices.getUserMedia(constraints);
      setAudioMode("call");
    }
    // The camera goes through the effects picked during this call (if any) before it is sent.
    const cam = s.getVideoTracks()[0] ?? null;
    rawCam.current = cam;
    s.getTracks().forEach(watchTrack);
    if (cam) {
      const out = await route(cam);
      if (out !== cam) {
        s.removeTrack(cam);
        s.addTrack(out);
      }
    }
    local.current = s;
    setStreams((x) => ({ ...x, local: s }));
    return s;
  }

  /** The effects engine, made on first use. If the phone takes its graphics memory back mid-call, the plain camera is sent again. */
  function engine(): EffectsEngine {
    if (!fx.current || fx.current.failed) {
      const e = new EffectsEngine();
      e.onStatus = setFxStatus;
      e.onFail = () => {
        if (fx.current === e) fx.current = null;
        const cam = rawCam.current;
        if (cam && cam.readyState === "live" && !viewRef.current.sharing) void sendVideo(cam);
      };
      fx.current = e;
    }
    return fx.current;
  }

  /** The track to send for this camera track: itself, or the effects canvas when an effect is on. */
  async function route(cam: MediaStreamTrack): Promise<MediaStreamTrack> {
    if (!hasEffects(effectsRef.current)) {
      fx.current?.stop();
      return cam;
    }
    try {
      const out = await engine().start(cam, effectsRef.current);
      setFxStatus((x) => (x === "error" ? "idle" : x));
      return out;
    } catch (e) {
      console.warn("effects off", e);
      fx.current?.stop();
      setFxStatus("error");
      return cam;
    }
  }

  /**
   * The system can take the microphone or camera away mid-call (a phone call, another app using the
   * camera, the app sent to the background). When a track has ended, open a new one and put it in the
   * call, without renegotiating: the other person just hears and sees us again.
   */
  const healing = useRef(false);
  /**
   * iPhone app: hands an accepted 1:1 call to the app's own engine. The page's camera and microphone
   * are let go first (the app opens its own), and the page's link to the call's channel closes
   * without a hangup: the app joins the same channel and the other side sees nothing change.
   * Returns false when the app could not take it (the web engine goes on).
   */
  async function goNative(s: CallSession, role: "caller" | "callee", ice: RTCIceServer[], peerDevice?: string) {
    const call = callRef.current;
    const v = viewRef.current;
    if (!call || session.current !== s) return false;
    local.current?.getTracks().forEach((t) => t.stop());
    local.current = null;
    rawCam.current?.stop();
    rawCam.current = null;
    fx.current?.stop();
    setStreams({ local: null, remote: null });
    const snap = await startNativeCall({
      callId: call.id,
      role,
      deviceId: deviceId.current,
      userId: viewerId,
      peerDevice,
      video: call.video,
      ice,
      peerName: v.peer?.display_name ?? "",
      peerAvatar: v.peer?.avatar_url ?? null,
      conversationId: call.conversationId,
    });
    if (!snap) {
      trace(call.id, "native-refused", { role });
      return false;
    }
    if (session.current !== s) {
      // Hung up while the app was starting.
      nativeRtc.hangup("page-gone");
      return true;
    }
    nativeOn.current = true;
    session.current = null;
    s.close(false);
    trace(call.id, "native-handoff", { role });
    flushTrace(call.id, false);
    apply((x) => ({ ...x, native: true, ...fromSnapshot(snap, x) }));
    carryFx();
    return true;
  }

  /** Native call to group call: the app lets go of the call and the page opens its camera again. */
  async function leaveNative() {
    const id = callRef.current?.id;
    nativeOn.current = false;
    natFxRef.current?.forget();
    // From here on the old call is nobody's: the system telling us it ended must not end the new one.
    callRef.current = null;
    await nativeRtc.detach();
    if (id) endNativeCall(id);
    patch({ native: false });
    const v = viewRef.current;
    try {
      await getMedia(v.video || v.camOn, id);
    } catch {
      // no microphone: the group call still shows; healMedia tries again on return
    }
  }

  async function healMedia() {
    const v = viewRef.current;
    const stream = local.current;
    if (!stream || healing.current || v.phase === "idle" || v.phase === "ended" || v.phase === "incoming") return;
    healing.current = true;
    try {
      const mic = stream.getAudioTracks()[0];
      if (!mic || mic.readyState === "ended") {
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: AUDIO_CONSTRAINTS });
          const t = s.getAudioTracks()[0];
          if (t && local.current === stream) {
            trace(callRef.current?.id ?? groupInfo.current?.id, "mic-reopened");
            if (mic) stream.removeTrack(mic);
            t.enabled = viewRef.current.micOn;
            stream.addTrack(t);
            watchTrack(t);
            await session.current?.setAudioTrack(t);
            group.current?.setAudioTrack(t);
            setStreams((x) => ({ ...x, local: new MediaStream(stream.getTracks()) }));
          } else t?.stop();
        } catch {
          // refused or busy (a phone call is still on): tried again on the next return to the app
        }
      }
      const now = viewRef.current;
      if (now.camOn && !now.sharing && (!rawCam.current || rawCam.current.readyState === "ended")) {
        trace(callRef.current?.id ?? groupInfo.current?.id, "camera-reopened");
        await setCamera(true, now.facing);
      }
    } finally {
      healing.current = false;
    }
  }
  const healRef = useRef(healMedia);
  healRef.current = healMedia;
  /** Heal at once when a track ends while the member is looking; otherwise on the way back to the app. */
  function watchTrack(t: MediaStreamTrack) {
    t.addEventListener("ended", () => {
      if (document.visibilityState === "visible") window.setTimeout(() => void healRef.current(), 300);
    });
  }

  /** Puts a new outgoing video track in the call and in my preview. */
  async function sendVideo(track: MediaStreamTrack | null) {
    const stream = local.current;
    if (!stream) return;
    for (const old of stream.getVideoTracks()) if (old !== track) stream.removeTrack(old);
    if (track && !stream.getVideoTracks().includes(track)) stream.addTrack(track);
    await session.current?.setVideoTrack(track);
    group.current?.setVideoTrack(track);
    setStreams((x) => ({ ...x, local: new MediaStream(stream.getTracks()) }));
  }

  const onConnection = useCallback((state: RTCPeerConnectionState) => {
    if (state === "connected") {
      for (const t of [failTimer, giveUpTimer]) {
        if (t.current) window.clearTimeout(t.current);
        t.current = null;
      }
      apply((v) => ({ ...v, phase: "active", reconnecting: false, startedAt: v.startedAt ?? Date.now() }));
      // Tell the other side our mic/camera state now that they surely hear us.
      session.current?.send("media", { mic: viewRef.current.micOn, cam: viewRef.current.camOn }, session.current.peerDevice);
      void keepAwake();
      flushTrace(callRef.current?.id, false);
    } else if (state === "disconnected" || state === "failed") {
      patch({ reconnecting: true });
      if (state === "failed") session.current?.restart();
      // Give the network a moment (lift, tunnel, Wi-Fi to 4G), then keep asking for a new path until
      // it is back, or give up after 25 s of this drop (an earlier drop that healed does not count).
      const s = session.current;
      const still = () => session.current === s && viewRef.current.reconnecting;
      if (!failTimer.current) {
        const again = () => {
          failTimer.current = null;
          if (!still()) return;
          s?.rescue();
          failTimer.current = window.setTimeout(again, 3000);
        };
        failTimer.current = window.setTimeout(again, 4000);
      }
      if (!giveUpTimer.current) {
        giveUpTimer.current = window.setTimeout(() => {
          giveUpTimer.current = null;
          if (still()) finish("failed", true, "reconnect-timeout");
        }, 25_000);
      }
    }
  }, [apply, finish, keepAwake, patch]);

  const handlers = useCallback((s: () => CallSession | null) => ({
    onRemoteTrack: (stream: MediaStream) => {
      remote.current = stream;
      setStreams((x) => ({ ...x, remote: stream }));
    },
    onConnection,
    onSignal: (sig: Sig) => {
      const me = s();
      const call = callRef.current;
      if (!me || !call || me !== session.current) return;
      if (call.role === "caller") {
        // Only the device that answered may talk to us after "accept".
        if (sig.k === "accept") {
          if (!me.peerDevice) trace(call.id, "accepted");
          if (me.peerDevice) {
            // Our "taken" got lost: say it again to the device we are talking to.
            if (sig.f === me.peerDevice) me.send("taken", undefined, sig.f);
            return;
          }
          me.peerDevice = sig.f;
          me.send("taken", undefined, sig.f);
          void stopOtherPhones(call.id, call.conversationId).catch(() => undefined);
          silence();
          clearTimers();
          patch({ phase: "connecting" });
          const web = () => {
            if (session.current !== me) return;
            if (local.current && call.ice) me.connect(call.ice, local.current, "caller");
            // Until the call connects, repeat our offer and candidates every few seconds (lost broadcasts).
            let n = 0;
            const nudge = () => {
              if (session.current !== me || viewRef.current.phase !== "connecting") return;
              if (n++ >= 8) return finish("failed", true, "caller-no-connect");
              me.resend();
              later(nudge, 3000);
            };
            later(nudge, 3000);
          };
          // iPhone app: the app's own engine takes the call over from here (lib/native-rtc.ts).
          if (nativeCapable.current && call.ice) {
            void goNative(me, "caller", call.ice, sig.f).then(async (ok) => {
              if (ok || session.current !== me) return;
              try {
                await getMedia(call.video, call.id);
              } catch (e) {
                return finish(mediaError(e), true, "native-fallback-media");
              }
              web();
            });
          } else web();
          return;
        }
        if (me.peerDevice && sig.f !== me.peerDevice) return;
        if (!me.peerDevice && (sig.k === "decline" || sig.k === "busy")) {
          // Busy: they never saw this call, so it is left as a missed one, like any phone does.
          void endRing(call.id, call.conversationId, sig.k === "busy").catch(() => undefined);
          finish(sig.k === "decline" ? "declined" : "busy", false);
          return;
        }
      } else {
        if (sig.k === "taken") {
          if (sig.t !== me.deviceId) finish("answeredElsewhere", false);
          else me.peerDevice = sig.f;
          return;
        }
        if (sig.k === "cancel") {
          finish(null, false);
          return;
        }
      }
      if (sig.k === "hangup") finish("ended", false);
      else if (sig.k === "media") {
        const d = sig.d as { mic?: boolean; cam?: boolean; screen?: boolean; away?: boolean; stall?: number };
        patch({ remoteMic: d.mic !== false, remoteCam: Boolean(d.cam), remoteScreen: Boolean(d.screen), remoteAway: Boolean(d.away) });
        helpRef.current(d);
      } else if (sig.k === "upgrade") {
        const gid = String((sig.d as { gid?: unknown })?.gid ?? "");
        if (/^[0-9a-f-]{36}$/i.test(gid)) void groupIce().then((r) => r && r.ok && moveToGroupRef.current(gid, r.ice)).catch(() => undefined);
      } else if (sig.k === "react") {
        const e = String((sig.d as { e?: unknown })?.e ?? "").slice(0, 16);
        if (e) showReaction(e, false);
      }
    },
    // getMedia and goNative only read refs and stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [clearTimers, finish, later, onConnection, patch, silence]);

  // ---- outgoing ----
  const call = useCallback(async (conversationId: string, video: boolean, peer: Peer) => {
    if (viewRef.current.phase !== "idle" || !enabled) return;
    unlockAudio();
    apply({ ...IDLE, phase: "outgoing", peer, video, role: "caller", camOn: video, remoteCam: video, conversationId });
    if (!callsSupported()) return finish("unsupported", false);
    let stream: MediaStream;
    try {
      stream = await getMedia(video);
    } catch (e) {
      return finish(mediaError(e), false);
    }
    const phase = () => viewRef.current.phase as Phase;
    if (phase() !== "outgoing") {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const r = await startCall(conversationId, video).catch(() => null);
    if (r?.ok) trace(r.callId, "started", { video }, "caller");
    if (!r || !r.ok) {
      const err = r && !r.ok ? r.error : "failed";
      return finish(err === "blocked" ? "blocked" : err === "notFollowed" ? "notFollowed" : err === "unavailable" ? "unavailable" : "failed", false);
    }
    if (phase() !== "outgoing") {
      // Hung up while we were setting up.
      stream.getTracks().forEach((t) => t.stop());
      // Another call took its place (we were calling each other): that is not a missed call.
      void endRing(r.callId, conversationId, !callRef.current).catch(() => undefined);
      return;
    }
    callRef.current = { id: r.callId, conversationId, video, role: "caller", ice: r.ice };
    patch({ peer: r.peer });
    const s: CallSession = new CallSession(r.callId, viewerId, deviceId.current, handlers(() => s));
    session.current = s;
    try {
      await s.join();
    } catch {
      return finish("failed", false, "caller-join");
    }
    if (session.current !== s) return;
    s.send("media", { mic: true, cam: video });
    stopSound.current = startRingback();
    // Ring again every 4 s; every 8 s the notification is sent again too, so a locked phone keeps buzzing.
    let rang = 0;
    every(() => {
      if (!s.peerDevice && session.current === s) void ringAgain(r.callId, conversationId, video, ++rang % 2 === 0).catch(() => undefined);
    }, RING_EVERY);
    later(() => {
      if (session.current === s && !s.peerDevice) {
        s.send("cancel");
        void endRing(r.callId, conversationId, true).catch(() => undefined);
        finish("noAnswer", false);
      }
    }, RING_TIMEOUT);
    // getMedia only reads refs and stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply, enabled, every, finish, handlers, later, patch, viewerId]);

  // ---- incoming ----
  useEffect(() => {
    if (!enabled || !inbox) return;
    const supabase = supabaseBrowser();
    const ch = supabase
      .channel(inbox, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "ring" }, ({ payload }: { payload: Ring }) => {
        if (!payload?.call_id || payload.from?.id === viewerId) return;
        const heard = rings.current.get(payload.call_id) ?? { n: 0, at: 0 };
        heard.n++;
        heard.at = Date.now();
        rings.current.set(payload.call_id, heard);
        if (seen.current.has(payload.call_id)) return;
        const now = viewRef.current;
        const plan = onAir.value || !callsSupported() ? "busy" : planRing({ phase: now.phase, peerId: now.peer?.id ?? null, reconnecting: now.reconnecting, group: Boolean(now.group || payload.group), viewerId, fromId: payload.from.id, rings: heard.n });
        if (!payload.group) trace(payload.call_id, `ring:${plan}`, { phase: now.phase, n: heard.n }, "callee");
        // Waiting, or busy: this call is not "seen", so its next ring (4 s later) is looked at again.
        if (plan === "wait" || plan === "ignore") return;
        if (plan === "yield") {
          // We are calling each other: mine stops, theirs is answered at once (or rings, when one of
          // the two is a video call and the other is not: nobody's camera comes on unasked).
          if (now.video === Boolean(payload.video)) pendingAnswer.current = payload.call_id;
          const own = callRef.current;
          session.current?.send("cancel");
          if (own) void endRing(own.id, own.conversationId, false).catch(() => undefined);
          finish(null, false, "glare");
        }
        if (plan === "replace") finish(null, now.phase !== "incoming", "called-again");
        if (plan !== "busy") seen.current.add(payload.call_id);
        // Already on a call: say so, without disturbing the current one.
        if (plan === "busy" && !payload.group) {
          const busy = new CallSession(payload.call_id, viewerId, deviceId.current, { onSignal: () => {}, onRemoteTrack: () => {}, onConnection: () => {} });
          void busy.join().then(() => busy.send("busy")).catch(() => {}).finally(() => window.setTimeout(() => {
            busy.close(false);
            flushTrace(payload.call_id);
          }, 600));
          return;
        }
        if (payload.group) {
          if (plan === "busy") return; // they simply keep ringing elsewhere
          groupInfo.current = { id: payload.call_id, conversationId: payload.conversation_id, title: payload.group.title, invited: [], video: Boolean(payload.video), caller: false };
          apply({ ...IDLE, phase: "incoming", peer: payload.from, video: Boolean(payload.video), role: "callee", camOn: Boolean(payload.video), remoteCam: Boolean(payload.video), conversationId: payload.conversation_id, group: { title: payload.group.title, members: [], invited: [] } });
          // Listen on the call's channel now: if I answer on my other phone, this one stops ringing.
          const g: GroupSession = new GroupSession(payload.call_id, me(), deviceId.current, groupHandlers(() => g));
          group.current = g;
          void g.join().catch(() => {});
          if (pendingAnswer.current === payload.call_id) {
            pendingAnswer.current = null;
            acceptRef.current();
            return;
          }
          stopSound.current = startRingtone();
          later(() => {
            if (group.current === g && viewRef.current.phase === "incoming") finish(null, false);
          }, RING_TIMEOUT + 5000);
          return;
        }
        callRef.current = { id: payload.call_id, conversationId: payload.conversation_id, video: Boolean(payload.video), role: "callee" };
        apply({ ...IDLE, phase: "incoming", peer: payload.from, video: Boolean(payload.video), role: "callee", camOn: Boolean(payload.video), remoteCam: Boolean(payload.video), conversationId: payload.conversation_id });
        trace(payload.call_id, "ring-received", { video: Boolean(payload.video) }, "callee");
        const s: CallSession = new CallSession(payload.call_id, viewerId, deviceId.current, handlers(() => s));
        session.current = s;
        void s.join().catch(() => {});
        if (pendingAnswer.current === payload.call_id) {
          // Already answered on the phone's call screen (app): no ringing, pick up at once.
          pendingAnswer.current = null;
          trace(payload.call_id, "native-answer", {}, "callee");
          acceptRef.current();
          return;
        }
        stopSound.current = startRingtone();
        later(() => {
          if (session.current === s && viewRef.current.phase === "incoming") finish(null, false);
        }, RING_TIMEOUT + 5000);
        // The caller rings again every 4 s. Silence can mean that "cancel" got lost: ask.
        every(() => {
          if (Date.now() - heard.at < RING_SILENCE) return;
          heard.at = Date.now() - RING_SILENCE + 6_000;
          stillRinging(payload.call_id);
        }, 2_000);
      })
      .on("broadcast", { event: "cancel" }, ({ payload }: { payload: { call_id?: string } }) => {
        if (payload?.call_id && (callRef.current?.id ?? groupInfo.current?.id) === payload.call_id && viewRef.current.phase === "incoming") finish(null, false);
        if (payload?.call_id) seen.current.add(payload.call_id);
      })
      .subscribe((status: string) => {
        // Joined again after a drop: what was said meanwhile is lost, a "cancel" included.
        if (status === "SUBSCRIBED" && viewRef.current.phase === "incoming" && callRef.current) stillRinging(callRef.current.id);
      });
    function stillRinging(id: string) {
      void callOver(id).then((over) => {
        if (!over || callRef.current?.id !== id || viewRef.current.phase !== "incoming") return;
        finish(null, false, "ring-over");
      }).catch(() => undefined);
    }
    // Back on screen or back online: a socket that died while the phone slept looks fine for up to
    // 50 s, and calls do not ring meanwhile. Ask it for a sign of life; without one it reconnects.
    let check = 0;
    const wake = () => {
      if (document.visibilityState !== "visible") return;
      void supabase.realtime.sendHeartbeat();
      window.clearTimeout(check);
      check = window.setTimeout(() => void supabase.realtime.sendHeartbeat(), 4_000);
    };
    wakeRef.current = wake;
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      window.clearTimeout(check);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      void supabase.removeChannel(ch);
    };
    // groupHandlers and me only read refs and the viewer's own profile
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply, enabled, every, finish, handlers, inbox, later, viewerId]);

  const accept = useCallback(async () => {
    if (groupInfo.current && group.current && viewRef.current.phase === "incoming") return acceptGroup();
    const call = callRef.current;
    const s = session.current;
    if (!call || !s || viewRef.current.phase !== "incoming") return;
    unlockAudio();
    silence();
    patch({ phase: "connecting" });
    // iPhone app: the app's own engine opens the microphone and camera and takes the call.
    // Answered on the lock screen, the page is only just starting: wait to know what this app can do.
    if (nativeCapable.current || (nativePlatform() && (await nativeRtcAvailable()))) {
      if (session.current !== s) return;
      trace(call.id, "answer-tapped", { native: true });
      const r = await answerIce(call.conversationId, call.id).catch(() => null);
      if (r && !r.ok && r.error === "over") return finish("ended", false, "already-over");
      if (!r || !r.ok) {
        s.send("decline");
        return finish("unavailable", false);
      }
      if (session.current !== s) return;
      if (await goNative(s, "callee", r.ice)) return;
      if (session.current !== s) return;
      trace(call.id, "native-fallback");
    }
    let stream: MediaStream;
    try {
      stream = await getMedia(call.video, call.id);
    } catch (e) {
      s.send("decline");
      return finish(mediaError(e), false);
    }
    trace(call.id, "answer-tapped");
    const r = await answerIce(call.conversationId, call.id).catch(() => null);
    if (r && !r.ok && r.error === "over") return finish("ended", false, "already-over");
    if (!r || !r.ok) {
      s.send("decline");
      return finish("unavailable", false);
    }
    if (session.current !== s) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    s.connect(r.ice, stream, "callee");
    pageRunsCall(call.id);
    s.send("media", { mic: true, cam: call.video });
    // Say "accept" until the caller's offer comes back (a broadcast can get lost on a weak network).
    let tries = 0;
    const sendAccept = () => {
      if (session.current !== s || viewRef.current.phase !== "connecting" || s.peerDevice) return;
      if (tries++ > 6) return finish("failed", true, "callee-no-offer");
      trace(s.callId, `accept-sent:${tries}`);
      s.send("accept");
      later(sendAccept, 1500);
    };
    sendAccept();
    // getMedia only reads refs and stable setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finish, later, patch, silence]);

  const decline = useCallback(() => {
    if (group.current) {
      // The group rings on for the others; my own other devices stop.
      if (groupInfo.current) void stopMyPhones(groupInfo.current.id, true).catch(() => undefined);
      return finish(null, false);
    }
    session.current?.send("decline");
    finish(null, false);
  }, [finish]);

  const hangup = useCallback(() => {
    if (group.current) return finish("ended", false);
    const call = callRef.current;
    const s = session.current;
    if (call?.role === "caller" && s && !s.peerDevice) {
      s.send("cancel");
      void endRing(call.id, call.conversationId, true).catch(() => undefined);
      return finish("ended", false);
    }
    finish("ended", true);
  }, [finish]);

  // Apps (Android and iPhone): answer and hang up from the phone's own call screen.
  useEffect(() => {
    moveToGroupRef.current = (gid, ice) => void moveToGroupFn.current(gid, ice, [], false);
    acceptRef.current = () => void accept();
    endRef.current = () => (viewRef.current.phase === "incoming" ? decline() : hangup());
  }, [accept, decline, hangup]);

  useEffect(() => {
    if (!enabled) return;
    let stop = () => {};
    let gone = false;
    const answered = (id: string) => {
      rememberNativeCall(id);
      if ((callRef.current?.id ?? groupInfo.current?.id) === id && viewRef.current.phase === "incoming") acceptRef.current();
      else if (!callRef.current && !groupInfo.current) {
        pendingAnswer.current = id;
        // The caller rings again every 4 s: nothing for 20 s means they gave up before we got here.
        window.setTimeout(() => {
          if (gone || pendingAnswer.current !== id) return;
          pendingAnswer.current = null;
          endNativeCall(id);
        }, 20_000);
      }
    };
    void Promise.all([takePendingAnswer(), currentNativeCall()]).then(([id, live]) => {
      // A call left on the phone's call screen by a page that died mid-call: end it. A call the
      // app's own engine is running is not a leftover: it goes on.
      endStrayNativeCalls(id, live?.callId ?? null);
      if (id && id !== live?.callId) answered(id);
    });
    void initNativeCalls({
      answer: answered,
      push: () => wakeRef.current(),
      end: (id) => {
        if ((callRef.current?.id ?? groupInfo.current?.id) === id) endRef.current();
        if (pendingAnswer.current === id) pendingAnswer.current = null;
      },
    }).then((s) => (gone ? s() : (stop = s)));
    return () => {
      gone = true;
      stop();
    };
  }, [enabled]);

  // iPhone app: the native engine's state, its end, and the signals the page still handles. A page
  // loaded again during a native call (iOS restarted the web view) shows that call again.
  useEffect(() => {
    if (!enabled) return;
    let stop = () => {};
    let gone = false;
    const mine = (id?: string) => nativeOn.current && Boolean(id) && (callRef.current?.id === id || group.current?.callId === id);
    void nativeRtcAvailable().then(async (ok) => {
      if (gone) return;
      nativeCapable.current = ok;
      if (!ok) return;
      const s = await listenNativeCall({
        state: (n) => {
          if (!mine(n.callId)) return;
          if (n.group) {
            // Group call: members go through the page's GroupSession (refreshGroup decides the phase).
            apply((v) => ({ ...v, micOn: n.micOn ?? v.micOn, camOn: n.camOn ?? v.camOn, facing: n.facing ?? v.facing }));
            const g = group.current;
            if (g && g.callId === n.callId) g.setNativeMembers(n.members ?? []);
            return;
          }
          apply((v) => ({ ...v, ...fromSnapshot(n, v) }));
        },
        ended: (e) => {
          if (!mine(e.callId)) return;
          const r = e.reason;
          finish(r === "declined" || r === "busy" || r === "answeredElsewhere" || r === "failed" ? r : "ended", false, "native-ended");
        },
        signal: (sig) => {
          if (!nativeOn.current) return;
          if (sig.k === "react") {
            const e = String((sig.d as { e?: unknown })?.e ?? "").slice(0, 16);
            if (e) showReaction(e, false);
          } else if (sig.k === "media") {
            // The app keeps mic, camera and "away"; a shared screen and a stopped picture are ours.
            const d = (sig.d ?? {}) as { screen?: boolean; stall?: number };
            if (!group.current) patch({ remoteScreen: Boolean(d.screen) });
            helpRef.current(d);
          } else if (sig.k === "upgrade") {
            const gid = String((sig.d as { gid?: unknown })?.gid ?? "");
            if (/^[0-9a-f-]{36}$/i.test(gid)) {
              void groupIce().then(async (r) => {
                if (!r || !r.ok || !nativeOn.current) return;
                await leaveNative();
                moveToGroupRef.current(gid, r.ice);
              }).catch(() => undefined);
            }
          }
        },
      });
      if (gone) return s();
      stop = s;
      const live = await currentNativeCall();
      if (gone || !live?.callId || viewRef.current.phase !== "idle") return;
      void natFx().restore();
      if (live.group) {
        // A group call the app kept going while the page reloaded.
        nativeOn.current = true;
        const g: GroupSession = new GroupSession(live.callId, me(), live.deviceId ?? deviceId.current, groupHandlers(() => g));
        g.goNative();
        group.current = g;
        groupInfo.current = { id: live.callId, conversationId: live.conversationId ?? "", title: live.peerName || null, invited: [], video: Boolean(live.video), caller: false };
        trace(live.callId, "native-resumed", { phase: live.phase, group: true });
        apply({ ...IDLE, native: true, phase: live.startedAt ? "active" : "connecting", startedAt: live.startedAt ?? null, video: Boolean(live.video), micOn: live.micOn ?? true, camOn: live.camOn ?? false, conversationId: live.conversationId ?? null, group: { title: live.peerName || null, members: [], invited: [] } });
        g.setNativeMembers(live.members ?? []);
        return;
      }
      nativeOn.current = true;
      callRef.current = { id: live.callId, conversationId: live.conversationId ?? "", video: Boolean(live.video), role: live.role ?? "caller" };
      trace(live.callId, "native-resumed", { phase: live.phase });
      const peer: Peer = { id: "", display_name: live.peerName ?? "", handle: "", avatar_url: live.peerAvatar ?? null };
      apply({ ...IDLE, native: true, peer, conversationId: live.conversationId ?? null, ...fromSnapshot(live, { ...IDLE, peer }) });
    });
    return () => {
      gone = true;
      stop();
    };
    // finish, apply and the helpers only read refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const media = useCallback(() => {
    const v = viewRef.current;
    return { mic: v.micOn, cam: v.camOn || v.sharing, screen: v.sharing };
  }, []);

  const mediaRef = useRef(media);
  mediaRef.current = media;

  const toggleMic = useCallback(() => {
    if (nativeOn.current) {
      const on = !viewRef.current.micOn;
      patch({ micOn: on });
      nativeRtc.setMic(on);
      return;
    }
    const track = local.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    patch({ micOn: track.enabled });
    session.current?.send("media", media(), session.current.peerDevice);
    group.current?.setMedia(media());
  }, [media, patch]);

  const setCamera = useCallback(async (on: boolean, facing: "user" | "environment" = viewRef.current.facing) => {
    if (nativeOn.current) {
      if (helpTimer.current) window.clearTimeout(helpTimer.current);
      patch({ camOn: on, facing });
      nativeRtc.setCamera(on, facing);
      return;
    }
    const s = session.current;
    if (!local.current) return;
    rawCam.current?.stop();
    rawCam.current = null;
    let track: MediaStreamTrack | null = null;
    if (on) {
      try {
        const v = await navigator.mediaDevices.getUserMedia({ video: { ...VIDEO_CONSTRAINTS, facingMode: facing } });
        rawCam.current = v.getVideoTracks()[0] ?? null;
        if (rawCam.current) watchTrack(rawCam.current);
      } catch {
        rawCam.current = null;
      }
      if (rawCam.current) track = await route(rawCam.current);
    } else {
      fx.current?.stop();
    }
    // While the screen is shared, the camera change waits for the sharing to stop.
    if (!viewRef.current.sharing) await sendVideo(track);
    patch({ camOn: Boolean(rawCam.current), facing });
    s?.send("media", media(), s.peerDevice);
    group.current?.setMedia(media());
    // route and sendVideo only read refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media, patch]);

  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setCanShare(Boolean(navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices) && !window.matchMedia("(pointer: coarse)").matches);
  }, []);
  // Video calls start on the loudspeaker, voice calls on the earpiece, headsets first (apps). A call
  // that becomes a group call opens its sound again: what the member chose comes back with it.
  useEffect(() => {
    if (view.phase !== "active") return;
    const v = viewRef.current;
    const chosen = soundChoice.current;
    if (chosen === "picker") return;
    void (chosen ? callAudio("speaker", chosen === "speaker") : startCallAudio(v.video || v.camOn)).then((r) => r && setAudio(r));
  }, [view.phase]);
  // My camera comes on in a voice call: I hold the phone in front of me now, so the sound leaves the
  // earpiece for the loudspeaker, as in WhatsApp. Never when only the other person's camera
  // comes on: the phone may still be against my ear. Off again, the sound stays where it is.
  useEffect(() => {
    if (!view.camOn || viewRef.current.phase !== "active" || soundChoice.current) return;
    void startCallAudio(true).then((r) => r && setAudio(r));
  }, [view.camOn]);
  // Android app: while a call is on, the phone keeps it alive behind other apps (the microphone
  // would otherwise be cut after a minute), shows it in the status bar with a hang-up button, keeps
  // the screen on and lets a video call float in a small window (mobile/android CallService).
  const onCall = view.phase === "outgoing" || view.phase === "connecting" || view.phase === "active";
  const callName = view.group ? view.group.title || "" : view.peer?.display_name ?? "";
  // A picture is on, whatever the call began as: a camera turned on in a voice call keeps the phone's
  // camera behind other apps and the floating window, and the screen never goes dark against the ear.
  const [mini, setMini] = useState(false);
  const ringing = view.phase === "incoming";
  const callPicture = view.camOn || view.remoteCam || Boolean(view.group?.members.some((m) => m.media.cam));
  useEffect(() => {
    let stale = false;
    void androidShell().then((a) => {
      if (!a || stale) return;
      const url = view.conversationId ? `/messages/${view.conversationId}` : "/messages";
      // `ringing`: this page rings now, so the phone's own ringing hands over to it, and the call
      // screen stays over the lock screen. `small`: the rest of the app shows, which a locked phone never does.
      const id = callRef.current?.id ?? groupInfo.current?.id;
      void a.shell.callState(onCall ? { active: true, video: callPicture, name: callName, url, call: id, small: mini } : { active: false, ringing, call: ringing ? id : undefined }).catch(() => {});
    });
    return () => {
      stale = true;
    };
  }, [onCall, ringing, mini, callPicture, view.conversationId, callName]);
  // "Raccrocher" on that status-bar notification, pressed while the app is behind another one.
  useEffect(() => {
    const onHangup = () => endRef.current();
    window.addEventListener("politique:hangup", onHangup);
    return () => window.removeEventListener("politique:hangup", onHangup);
  }, []);
  const readStats = useCallback(async (): Promise<CallStats | null> => {
    if (nativeOn.current) {
      const n = await nativeRtc.stats();
      return n ? { rtt: n.rtt ?? null, lost: n.lost ?? 0, received: n.received ?? 0, outKbps: n.outKbps ?? null, inKbps: null, width: n.width ?? null, height: n.height ?? null, fps: n.fps ?? null, frames: n.frames ?? null, inBytes: n.inBytes ?? 0, at: n.at ?? Date.now(), app: { outFps: n.outFps, outWidth: n.outWidth, camDown: n.camDown, camRestarts: n.camRestarts, freezes: n.freezes } } : null;
    }
    return group.current ? await group.current.stats() : (await session.current?.stats()) ?? null;
  }, []);

  /** The other phone says my picture stopped (`stall`: how many times it has asked): start my camera again. */
  async function helpCamera(d: { stall?: number }) {
    const n = Number(d.stall) || 0;
    const v = viewRef.current;
    if (n < 1 || !v.camOn || v.sharing || v.phase !== "active" || Date.now() - helpedAt.current < 5_000) return;
    helpedAt.current = Date.now();
    trace(callRef.current?.id, "stall-rx", { n, native: nativeOn.current });
    if (nativeOn.current) {
      // Newer builds look at their own camera and sender (NativeCallEngine, "stall").
      if (await nativeHeals()) return;
      if (n === 1) return nativeRtc.setCamera(true, v.facing);
      // Off and on: the picture's sender starts over too, not only the camera.
      nativeRtc.setCamera(false);
      if (helpTimer.current) window.clearTimeout(helpTimer.current);
      helpTimer.current = window.setTimeout(() => {
        helpTimer.current = null;
        if (nativeOn.current) nativeRtc.setCamera(true, v.facing);
      }, 400);
      return;
    }
    const s = session.current;
    const cam = rawCam.current;
    const sent = local.current?.getVideoTracks()[0] ?? null;
    if (n === 1 && cam?.readyState === "live" && !cam.muted && sent) {
      await s?.setVideoTrack(null);
      await s?.setVideoTrack(sent);
    } else await setCamera(true, v.facing);
    if (n >= 3) s?.restart();
  }
  const helpRef = useRef<(d: { stall?: number }) => void>(() => {});
  helpRef.current = (d) => void helpCamera(d);

  // While a call between two is on: watch their picture, ask for it again when it stops, and keep a
  // short record of how the call goes (lib/call-trace.ts), or a bad call on a real phone stays a mystery.
  useEffect(() => {
    if (view.phase !== "active" || view.group) return;
    const watch = new FreezeWatch();
    const id = callRef.current?.id;
    let n = 0;
    let busy = false;
    let before: CallStats | null = null;
    const tick = async () => {
      if (busy) return;
      busy = true;
      const s = await readStats().catch(() => null);
      busy = false;
      const v = viewRef.current;
      if (!s || v.phase !== "active" || callRef.current?.id !== id) return;
      const expect = v.remoteCam && !v.remoteAway && !v.remoteScreen && !v.reconnecting && document.visibilityState === "visible";
      const r = watch.beat({ at: s.at, expect, fps: s.fps, frames: s.frames, inBytes: s.inBytes, width: s.width });
      if (r.frozen !== v.remoteFrozen) patch({ remoteFrozen: r.frozen });
      if (r.nudge) {
        trace(id, "stall", { n: r.nudge, w: s.width, fps: s.fps });
        // My own camera may be lost at the same moment: asking for theirs must not say mine is on.
        const d = { mic: v.micOn, cam: (v.camOn && !s.app?.camDown) || v.sharing, screen: v.sharing, stall: r.nudge };
        if (nativeOn.current) nativeRtc.send("media", d);
        else {
          session.current?.send("media", d, session.current.peerDevice);
          if (r.nudge >= 3) session.current?.restart();
        }
      }
      if (n++ % 5 === 0 || r.nudge) {
        const kbps = before && s.at > before.at ? Math.round(((s.inBytes - before.inBytes) * 8) / (s.at - before.at)) : null;
        before = s;
        trace(id, "h", { fps: s.fps, w: s.width, kbps, rtt: s.rtt, lost: s.lost, cam: v.camOn, rcam: v.remoteCam, ...(v.reconnecting ? { rec: 1 } : {}), ...s.app });
      }
      // Sent every two minutes: the record survives an app that closes mid-call.
      if (n % 60 === 0) flushTrace(id, false);
    };
    const timer = window.setInterval(() => void tick(), 2000);
    return () => window.clearInterval(timer);
  }, [view.phase, view.group, patch, readStats]);

  // An accepted call that never connects must say so: the one who answered had no limit once the
  // other phone had been heard from, and stayed on "connecting".
  useEffect(() => {
    if (view.phase !== "connecting" || view.group) return;
    const t = window.setTimeout(() => finish("failed", true, "connect-timeout"), CONNECT_TIMEOUT);
    return () => window.clearTimeout(t);
  }, [view.phase, view.group, finish]);

  const toggleCam = useCallback(() => void setCamera(!viewRef.current.camOn), [setCamera]);
  const flip = useCallback(() => void setCamera(true, viewRef.current.facing === "user" ? "environment" : "user"), [setCamera]);

  // Back in the app (from another app, the lock screen or a phone call): wake the effects player and
  // reopen a microphone or camera the system took away.
  useEffect(() => {
    const back = () => {
      const p = viewRef.current.phase;
      if (p === "idle" || p === "ended" || p === "incoming") return;
      // A native call keeps its camera in the background itself (or says "video paused").
      if (nativeOn.current) return;
      const s = session.current;
      // Leaving the app: an iPhone stops the camera of a page in the background, and the other
      // person was left looking at a frozen picture. Tell them the video is paused instead.
      if (document.visibilityState !== "visible") {
        if (s && viewRef.current.video) s.send("media", { ...mediaRef.current(), cam: false, away: true }, s.peerDevice);
        return;
      }
      fx.current?.resume();
      // Back: the real state again (a camera that has to be reopened says so once it is).
      if (s && viewRef.current.video) s.send("media", mediaRef.current(), s.peerDevice);
      window.setTimeout(() => void healRef.current(), 400);
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
    };
  }, []);

  // Leaving or reloading the page ends the call properly for the other person.
  useEffect(() => {
    const bye = () => {
      if (viewRef.current.phase === "idle" || viewRef.current.phase === "ended") return;
      // A native call does not depend on the page: it goes on, and the next page shows it again.
      if (nativeOn.current) return;
      if (group.current) {
        if (viewRef.current.phase !== "incoming") group.current.close();
        return;
      }
      const call = callRef.current;
      if (call?.role === "caller" && !session.current?.peerDevice) session.current?.send("cancel");
      else if (viewRef.current.phase === "incoming") return;
      else session.current?.send("hangup");
    };
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, []);

  // The provider itself going away (signing out, leaving for a page outside the app's frame): hang
  // up and free the camera and microphone. Without this the call carried on with nobody to see it
  // and the camera light stayed on.
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => () => {
    // A native call goes on without the page (the system call screen and Dynamic Island show it).
    if (nativeOn.current) return;
    if (viewRef.current.phase !== "idle") finishRef.current(null, true, "unmount");
  }, []);

  // ---- group calls ----
  function me(): Peer {
    return selfPeer;
  }
  function refreshGroup() {
    const g = group.current;
    if (!g) return;
    const members = g.members();
    const connected = members.some((m) => m.state === "connected");
    apply((v) => {
      if (!v.group) return v;
      let phase = v.phase;
      let startedAt = v.startedAt;
      if (connected && (phase === "outgoing" || phase === "connecting")) {
        phase = "active";
        startedAt = startedAt ?? Date.now();
      }
      return { ...v, phase, startedAt, reconnecting: false, group: { ...v.group, members, invited: groupInfo.current?.invited ?? v.group.invited } };
    });
    if (connected) {
      silence();
      void keepAwake();
    }
    // Everyone else has left: the call is over for me too.
    if (!members.length && viewRef.current.phase === "active" && viewRef.current.startedAt) {
      later(() => {
        if (group.current === g && !g.members().length) finish("ended", false, "group-empty");
      }, 2500);
    }
  }
  function groupHandlers(getG: () => GroupSession | null) {
    return {
      onChange: () => {
        if (group.current === getG()) refreshGroup();
      },
      onReact: (e: string) => showReaction(e, false),
      onSelfElsewhere: () => {
        if (group.current === getG() && viewRef.current.phase === "incoming") finish("answeredElsewhere", false);
      },
    };
  }

  /**
   * Apps: the group call runs in the app's own engine (same protocol, so web and app phones mix).
   * The page lets go of its camera and microphone, keeps its channel only to hear "my other phone
   * answered", and shows the members the app reports. False: the app could not take it.
   */
  async function goNativeGroup(g: GroupSession, ice: RTCIceServer[]) {
    const gi = groupInfo.current;
    const v = viewRef.current;
    const video = gi?.video ?? v.video;
    local.current?.getTracks().forEach((t) => t.stop());
    local.current = null;
    rawCam.current?.stop();
    rawCam.current = null;
    fx.current?.stop();
    setStreams({ local: null, remote: null });
    const snap = await startNativeCall({
      callId: g.callId,
      role: "caller",
      deviceId: deviceId.current,
      userId: viewerId,
      video,
      ice,
      peerName: gi?.title || (lang === "fr" ? "Appel de groupe" : "Group call"),
      conversationId: gi?.conversationId || null,
      group: true,
      me: selfPeer,
    });
    if (!snap) {
      trace(g.callId, "native-refused", { group: true });
      try {
        await getMedia(v.video || v.camOn, g.callId);
      } catch {
        // healMedia tries again
      }
      return false;
    }
    if (group.current !== g) {
      nativeRtc.hangup("page-gone");
      return true;
    }
    nativeOn.current = true;
    g.goNative();
    trace(g.callId, "native-handoff", { group: true });
    apply((x) => ({ ...x, native: true, micOn: snap.micOn ?? x.micOn, camOn: snap.camOn ?? x.camOn }));
    g.setNativeMembers(snap.members ?? []);
    carryFx();
    return true;
  }

  async function enterGroup(g: GroupSession, ice: RTCIceServer[]) {
    if ((nativeCapable.current || (nativePlatform() && (await nativeRtcAvailable()))) && (await goNativeGroup(g, ice))) return;
    if (group.current !== g) return;
    pageRunsCall(g.callId);
    const stream = local.current;
    if (!stream) return;
    g.start(ice, stream, media());
    refreshGroup();
  }

  async function callGroup(conversationId: string, video: boolean, title: string | null) {
    if (viewRef.current.phase !== "idle" || !enabled) return;
    unlockAudio();
    apply({ ...IDLE, phase: "outgoing", peer: null, video, role: "caller", camOn: video, remoteCam: false, conversationId, group: { title, members: [], invited: [] } });
    if (!callsSupported()) return finish("unsupported", false);
    try {
      await getMedia(video);
    } catch (e) {
      return finish(mediaError(e), false);
    }
    if ((viewRef.current.phase as Phase) !== "outgoing") return finish(null, false);
    const r = await startGroupCall(conversationId, video).catch(() => null);
    if (!r || !r.ok) return finish("unavailable", false);
    if ((viewRef.current.phase as Phase) !== "outgoing") return finish(null, false);
    groupInfo.current = { id: r.callId, conversationId, title: r.title, invited: r.invited, video, caller: true, ice: r.ice };
    apply((v) => ({ ...v, group: { title: r.title, members: [], invited: r.invited } }));
    const g: GroupSession = new GroupSession(r.callId, me(), deviceId.current, groupHandlers(() => g));
    group.current = g;
    try {
      await g.join();
    } catch {
      return finish("failed", false, "group-join");
    }
    await enterGroup(g, r.ice);
    stopSound.current = startRingback();
    let rings = 0;
    every(() => {
      if (group.current !== g || (viewRef.current.phase as Phase) !== "outgoing") return;
      const joined = g.members().map((m) => m.peer.id);
      void ringGroupAgain(r.callId, conversationId, video, joined, ++rings % 2 === 0).catch(() => undefined);
    }, RING_EVERY);
    later(() => {
      if (group.current === g && !g.members().length) finish("noAnswer", false);
    }, RING_TIMEOUT);
  }

  async function acceptGroup() {
    const g = group.current;
    const gi = groupInfo.current;
    if (!g || !gi) return;
    unlockAudio();
    silence();
    patch({ phase: "connecting" });
    try {
      await getMedia(gi.video, gi.id);
    } catch (e) {
      return finish(mediaError(e), false);
    }
    const r = await groupIce().catch(() => null);
    if (!r || !r.ok) return finish("unavailable", false);
    if (group.current !== g) return;
    gi.ice = r.ice;
    // My other open pages hear me join on the call's channel; my phones ringing with the app closed do not.
    void stopMyPhones(gi.id, false).catch(() => undefined);
    await enterGroup(g, r.ice);
    later(() => {
      if (group.current === g && !g.connectedCount()) finish("failed", false, "group-no-connect");
    }, 30_000);
  }

  /** "Add someone": rings one more person into this call; a one-to-one call becomes a group call. */
  async function addPerson(p: Peer): Promise<string | null> {
    const v = viewRef.current;
    if (v.phase !== "active" && v.phase !== "outgoing" && v.phase !== "connecting") return null;
    if (group.current && groupInfo.current) {
      const gi = groupInfo.current;
      const size = group.current.members().length + 2;
      if (size > GROUP_MAX) return "full";
      const r = await inviteToCall(gi.id, p.id, v.video || v.camOn, gi.conversationId, gi.title, size).catch(() => null);
      if (!r || !r.ok) return r && !r.ok ? r.error : "failed";
      gi.invited = [...gi.invited.filter((x) => x.id !== p.id), r.peer];
      refreshGroup();
      return null;
    }
    // One-to-one: move both of us to a new group call, then ring the new person into it.
    const s = session.current;
    if (v.phase !== "active" || (!nativeOn.current && (!s || !s.peerDevice))) return "failed";
    const r = await groupIce().catch(() => null);
    if (!r || !r.ok) return "unavailable";
    const inv = await inviteToCall(r.callId, p.id, v.video || v.camOn, null, null, 3).catch(() => null);
    if (!inv || !inv.ok) return inv && !inv.ok ? inv.error : "failed";
    if (nativeOn.current) {
      nativeRtc.send("upgrade", { gid: r.callId });
      await leaveNative();
    } else s?.send("upgrade", { gid: r.callId }, s.peerDevice);
    await moveToGroup(r.callId, r.ice, [inv.peer], true);
    return null;
  }

  /** Leaves the one-to-one link for a group call, keeping my microphone, camera and effects. */
  async function moveToGroup(gid: string, ice: RTCIceServer[], invited: Peer[], caller: boolean) {
    const v = viewRef.current;
    if (v.phase === "idle" || v.phase === "ended") {
      // Hung up while the call was changing over.
      local.current?.getTracks().forEach((t) => t.stop());
      local.current = null;
      return;
    }
    const peer = v.peer;
    const old = session.current;
    session.current = null;
    // Close the old link without stopping my tracks (they move to the group links).
    old?.detach();
    callRef.current = null;
    groupInfo.current = { id: gid, conversationId: null, title: null, invited, video: v.video || v.camOn, caller, ice };
    apply((x) => ({ ...x, phase: "connecting", group: { title: null, members: [], invited }, remoteScreen: false }));
    const g: GroupSession = new GroupSession(gid, me(), deviceId.current, groupHandlers(() => g));
    group.current = g;
    try {
      await g.join();
    } catch {
      return finish("failed", false, "upgrade-join");
    }
    await enterGroup(g, ice);
    later(() => {
      if (group.current === g && !g.connectedCount()) finish("failed", false, "upgrade-no-connect");
    }, 30_000);
    void peer;
  }

  // ---- reactions ----
  function showReaction(e: string, mine: boolean) {
    const id = ++reactionId.current;
    setReactions((r) => [...r.slice(-24), { id, e, mine }]);
    window.setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 3600);
  }
  const sendReaction = (e: string) => {
    showReaction(e, true);
    if (nativeOn.current) nativeRtc.send("react", { e });
    session.current?.send("react", { e }, session.current.peerDevice);
    group.current?.react(e);
  };

  // ---- effects ----
  async function applyEffects(next: EffectsState) {
    if (nativeOn.current) return void (await natFx().apply(next));
    effectsRef.current = next;
    setEffects(next);
    const cam = rawCam.current;
    if (!cam || viewRef.current.sharing) return;
    const sending = local.current?.getVideoTracks()[0];
    if (hasEffects(next) && fx.current && sending && sending !== cam && sending.readyState === "live") {
      fx.current.update(next); // already running: the same track keeps going, only the look changes
      return;
    }
    const out = await route(cam);
    if (local.current?.getVideoTracks()[0] !== out) await sendVideo(out);
  }
  async function pickPhoto(f: File) {
    fxPhoto.current = f;
    if (nativeOn.current) return void (await natFx().setPhoto(f));
    try {
      await engine().setPhoto(f);
      await applyEffects({ ...effectsRef.current, bg: "photo" });
    } catch {
      setFxStatus("error");
    }
  }

  // ---- screen sharing (computers) ----
  async function toggleShare() {
    if (viewRef.current.sharing) {
      screenTrack.current?.stop();
      screenTrack.current = null;
      patch({ sharing: false });
      const cam = rawCam.current;
      await sendVideo(cam ? await route(cam) : null);
      session.current?.send("media", media(), session.current.peerDevice);
      group.current?.setMedia(media());
      return;
    }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      const track = s.getVideoTracks()[0];
      if (!track) return;
      (track as MediaStreamTrack & { contentHint?: string }).contentHint = "detail";
      screenTrack.current = track;
      // The browser's own "Stop sharing" button ends the track: go back to the camera then.
      track.onended = () => {
        if (screenTrack.current === track) void toggleShare();
      };
      patch({ sharing: true });
      await sendVideo(track);
      session.current?.send("media", media(), session.current.peerDevice);
      group.current?.setMedia(media());
    } catch {
      // cancelled by the member
    }
  }

  // ---- sound output (iPhone app) ----
  async function speaker() {
    const on = !audio?.speaker;
    soundChoice.current = on ? "speaker" : "quiet";
    const r = await callAudio("speaker", on);
    if (r) setAudio(r);
  }
  async function audioOut() {
    soundChoice.current = "picker";
    const r = await callAudio("picker");
    if (r) setAudio(r);
  }

  moveToGroupFn.current = moveToGroup;
  const t = callText(lang);
  return (
    <CallContext.Provider value={{ enabled: enabled && supported, busy: view.phase !== "idle", call: (c, v, p) => void call(c, v, p), callGroup: (c, v, title) => void callGroup(c, v, title) }}>
      {children}
      {view.phase !== "idle" && (
        <CallScreen
          view={view}
          local={streams.local}
          remote={streams.remote}
          t={t}
          lang={lang}
          onAccept={() => void accept()}
          onDecline={decline}
          onMini={setMini}
          onHangup={hangup}
          onMic={toggleMic}
          onCam={toggleCam}
          onFlip={flip}
          reactions={reactions}
          onReact={sendReaction}
          effects={effects}
          effectsStatus={fxStatus}
          onEffects={(s) => void applyEffects(s)}
          onPhoto={(f) => void pickPhoto(f)}
          canShare={canShare}
          onShare={() => void toggleShare()}
          audio={audio}
          onSpeaker={() => void speaker()}
          onAudioOut={() => void audioOut()}
          onMicModes={() => void callAudio("micModes").then((r) => r && setAudio(r))}
          readStats={readStats}
          onAddPerson={addPerson}
          me={selfPeer}
        />
      )}
    </CallContext.Provider>
  );
}
