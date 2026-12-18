"use client";

import { SmartImg } from "@/app/components/ui/smart-img";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Avatar } from "@/app/components/ui/avatar";
import { useScrollLock } from "@/app/components/ui/sheet";
import type { CallAudioState } from "./call-provider";
import type { CallDict } from "@/lib/call-i18n";
import type { CallStats } from "@/lib/call-session";
import type { EffectsState, EffectsStatus } from "@/lib/call-effects";
import { hasEffects } from "@/lib/call-effects";
import { useBack } from "@/lib/back";
import { haptic } from "@/lib/haptics";
import type { CallView } from "./call-provider";
import { Bars, CallIcons, MORE_REACTIONS, MoreIcons, QUICK_REACTIONS, ReactionsLayer, useCallQuality, useDragToCorner, type Corner, type FloatingReaction } from "./call-parts";
import { EffectsPanel } from "./effects-panel";
import { useMediaEl } from "./use-media-el";
import { FitVideo } from "./fit-video";
import { nativeRtc, slotOf, type Slot } from "@/lib/native-rtc";
import { AddPersonSheet, GroupGrid } from "./group-parts";
import type { Peer } from "@/lib/call-actions";

export { CallIcons };

/**
 * Native call (iPhone app): tells the app where the call screen wants the two pictures, every
 * frame while it changes (drag of the small tile, minimise, rotation), and makes the rest of the
 * page see-through while the native video is under it (globals.css, html.native-call-under).
 */
function useNativeSlots(nat: boolean, mini: boolean, under: boolean) {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle("native-call-under", nat && under);
    return () => html.classList.remove("native-call-under");
  }, [nat, under]);
  useEffect(() => {
    if (!nat) return;
    let last = "";
    let raf = 0;
    const read = () => {
      const pick = (who: string): Slot | null => {
        const el = document.querySelector(`[data-native-video="${who}"]`);
        return slotOf(el, el?.getAttribute("data-fit") !== "contain");
      };
      const remote = pick("remote");
      const local = pick("local");
      // Group calls: one slot per member, data-native-video="g:<device id>".
      const group: Record<string, Slot> = {};
      document.querySelectorAll('[data-native-video^="g:"]').forEach((el) => {
        const s = slotOf(el, el.getAttribute("data-fit") !== "contain");
        if (s) group[(el.getAttribute("data-native-video") ?? "").slice(2)] = s;
      });
      const key = JSON.stringify([remote, local, mini, group]);
      if (key !== last) {
        last = key;
        nativeRtc.layout(remote, local, mini, group);
      }
      raf = requestAnimationFrame(read);
    };
    raf = requestAnimationFrame(read);
    return () => {
      cancelAnimationFrame(raf);
      nativeRtc.layout(null, null, false);
    };
  }, [nat, mini]);
}

function useTimer(start: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!start) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [start]);
  if (!start) return null;
  const s = Math.max(0, Math.floor((now - start) / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}


/** A round button of the incoming-call screen (Decline / Answer), with its label below. */
function Big({ label, onClick, tone, children }: { label: string; onClick: () => void; tone: "red" | "green"; children: React.ReactNode }) {
  return (
    <span className="flex flex-col items-center gap-2">
      <button type="button" aria-label={label} title={label} onClick={onClick} className={`press flex h-[72px] w-[72px] items-center justify-center rounded-full text-white shadow-xl transition active:scale-95 ${tone === "red" ? "bg-[#E5484D]" : "bg-[#22C55E]"}`}>
        {children}
      </button>
      <span className="text-[13px] text-white/85">{label}</span>
    </span>
  );
}

/** A button of the floating control bar: glass when off, white when on, red to hang up. */
function Ctl({ label, onClick, on = false, red = false, children, pressed }: { label: string; onClick: () => void; on?: boolean; red?: boolean; children: React.ReactNode; pressed?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`press flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full transition active:scale-95 ${red ? "bg-[#E5484D] text-white" : on ? "bg-white text-[#16181C]" : "bg-white/15 text-white"}`}
    >
      {children}
    </button>
  );
}

// Top corners sit below the round buttons on the right (add someone, chat), so my video never covers them.
const CORNER_TILE: Record<Corner, string> = {
  tl: "left-3 top-[calc(max(env(safe-area-inset-top),14px)+116px)]",
  tr: "right-3 top-[calc(max(env(safe-area-inset-top),14px)+116px)]",
  bl: "left-3 bottom-[calc(max(env(safe-area-inset-bottom),16px)+104px)]",
  br: "right-3 bottom-[calc(max(env(safe-area-inset-bottom),16px)+104px)]",
};
// The minimized call stays clear of the status bar and of the app's bottom bar.
const CORNER_MINI: Record<Corner, string> = {
  tl: "left-3 top-[calc(max(env(safe-area-inset-top),10px)+8px)]",
  tr: "right-3 top-[calc(max(env(safe-area-inset-top),10px)+8px)]",
  bl: "left-3 bottom-[calc(max(env(safe-area-inset-bottom),10px)+84px)] lg:bottom-6",
  br: "right-3 bottom-[calc(max(env(safe-area-inset-bottom),10px)+84px)] lg:bottom-6 lg:right-6",
};

export type CallScreenProps = {
  view: CallView;
  local: MediaStream | null;
  remote: MediaStream | null;
  t: CallDict;
  lang: "fr" | "en";
  onAccept: () => void;
  onDecline: () => void;
  onHangup: () => void;
  onMic: () => void;
  onCam: () => void;
  onFlip: () => void;
  reactions: FloatingReaction[];
  onReact: (e: string) => void;
  effects: EffectsState;
  effectsStatus: EffectsStatus;
  onEffects: (s: EffectsState) => void;
  onPhoto: (f: File) => void;
  canShare: boolean;
  onShare: () => void;
  audio: CallAudioState | null;
  onSpeaker: () => void;
  onAudioOut: () => void;
  onMicModes: () => void;
  readStats: () => Promise<CallStats | null>;
  onAddPerson: (p: Peer) => Promise<string | null>;
  me: Peer;
};

/**
 * The call screen, built like the best messaging apps:
 * - the other person's video fills the screen; a tap hides every control so only the images remain;
 * - my own video sits in a corner, can be dragged to any corner, tapped to swap with theirs, and
 *   carries the camera switch and the effects button;
 * - a floating glass bar: More (reactions, screen sharing, mic mode, call quality), speaker, camera,
 *   microphone, hang up;
 * - the minimize button shrinks the call to a small window that can be dragged around while the
 *   member keeps using POLITIQUE (the call itself never stops: it lives in the app layout).
 */
export function CallScreen(p: CallScreenProps) {
  const { view, local, remote, t } = p;
  const router = useRouter();
  const timer = useTimer(view.phase === "active" ? view.startedAt : null);
  const remoteTick = remote?.getTracks().map((x) => x.id).join() ?? "";
  const remoteAudio = useMediaEl<HTMLAudioElement>(remote, remoteTick);
  const localTick = local?.getVideoTracks()[0]?.id;
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(window.matchMedia("(pointer: coarse)").matches), []);

  const [mini, setMini] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [sheet, setSheet] = useState<null | "more" | "effects" | "quality" | "lock" | "add">(null);
  const [allEmoji, setAllEmoji] = useState(false);
  const [swapped, setSwapped] = useState(false);
  const [tileCorner, setTileCorner] = useState<Corner>("tr");
  const [miniCorner, setMiniCorner] = useState<Corner>("tr");
  const [poke, setPoke] = useState(0);

  const live = view.phase === "active" || view.phase === "connecting" || view.phase === "outgoing";
  // Android's back gesture on the full call screen: an open panel closes, then the call shrinks to
  // its small window and the app is usable again. It never hangs up, and never moves the page behind.
  useBack(!mini, () => {
    if (sheet) setSheet(null);
    else if (live) setMini(true);
    return true;
  });
  // Android: the app became a small floating window over another app (a video call, on leaving the
  // app). It shows the call alone, full size, without buttons (globals.css, html.pip-window).
  useEffect(() => {
    const onPip = (e: Event) => {
      const on = Boolean((e as Event & { active?: boolean }).active);
      document.documentElement.classList.toggle("pip-window", on);
      if (on) {
        setMini(false);
        setSheet(null);
      }
    };
    window.addEventListener("politique:pip", onPip);
    return () => {
      window.removeEventListener("politique:pip", onPip);
      document.documentElement.classList.remove("pip-window");
    };
  }, []);
  const peer = view.peer;
  const group = view.group;
  const [floatOk, setFloatOk] = useState(false);
  useEffect(() => setFloatOk(canFloat()), []);
  // The floating window never outlives the call or their video.
  useEffect(() => () => leaveFloat(), []);
  const gridMode = Boolean(group) && view.phase !== "incoming" && view.phase !== "ended";
  const groupName = group ? group.title || [...group.members.map((m) => m.peer.display_name), ...group.invited.filter((p) => !group.members.some((m) => m.peer.id === p.id)).map((p) => p.display_name)].slice(0, 3).join(", ") || t.groupCall : "";
  const title = group ? (view.phase === "incoming" ? group.title || peer?.display_name || t.groupCall : groupName) : peer?.display_name ?? "";
  // iPhone app, native call: the pictures are the app's own views, placed under the page at the
  // data-native-video slots (lib/native-rtc.ts); the page never holds the video itself.
  const nat = view.native;
  const showRemoteVideo = !group && view.remoteCam && (nat || Boolean(remote?.getVideoTracks().length)) && (view.phase === "active" || view.phase === "connecting");
  const showLocalVideo = !gridMode && view.camOn && (nat || Boolean(local?.getVideoTracks().length)) && view.phase !== "ended";
  // Swapping only makes sense with two videos; before they answer, my own camera fills the screen.
  const bigLocal = showLocalVideo && (!showRemoteVideo ? view.video && view.phase !== "incoming" : swapped);
  const bigRemote = showRemoteVideo && !bigLocal;
  const smallLocal = showLocalVideo && !bigLocal;
  const smallRemote = showRemoteVideo && bigLocal;
  const videoMode = bigLocal || bigRemote || gridMode;
  useEffect(() => {
    if (!showRemoteVideo || view.phase === "ended") leaveFloat();
  }, [showRemoteVideo, view.phase]);

  // Ended: come back full size so "Call ended" is seen; no call: reset for the next one.
  useEffect(() => {
    if (view.phase === "ended" || view.phase === "incoming") {
      setMini(false);
      setSheet(null);
      setChrome(true);
    }
  }, [view.phase]);

  // Lock the page behind the full call screen only; a minimized call leaves the app usable.
  useScrollLock(!mini);

  // Controls hide themselves after a few quiet seconds of video, like every video call app.
  useEffect(() => {
    if (!chrome || !videoMode || view.phase !== "active" || sheet || mini) return;
    const id = window.setTimeout(() => setChrome(false), 6000);
    return () => window.clearTimeout(id);
  }, [chrome, videoMode, view.phase, sheet, mini, poke]);

  const quality = useCallQuality(p.readStats, view.phase === "active" && (chrome || sheet === "quality") && !mini);

  const onStage = (e: React.MouseEvent) => {
    if ((e.target as Element).closest("button,[data-keep]")) return;
    if (sheet) {
      setSheet(null);
      setAllEmoji(false);
      return;
    }
    if (videoMode && view.phase === "active") setChrome((c) => !c);
    setPoke((n) => n + 1);
  };

  const react = (e: string) => {
    haptic("light");
    p.onReact(e);
    setPoke((n) => n + 1);
  };

  const tileRef = useDragToCorner(setTileCorner, () => {
    if (showRemoteVideo && showLocalVideo) setSwapped((s) => !s);
  }, !mini && (smallLocal || smallRemote));
  const miniRef = useDragToCorner(setMiniCorner, () => setMini(false), mini);
  const setPanelRef = useCallback((el: HTMLDivElement | null) => {
    (miniRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
  }, [miniRef]);

  const status =
    view.phase === "ended" ? (view.reason ? t[view.reason === "ended" ? "ended" : view.reason] : t.ended)
    : view.phase === "incoming" ? (group ? (group.title && peer ? `${t.groupIncoming} · ${peer.display_name}` : t.groupIncoming) : view.video ? t.incomingVideo : t.incomingVoice)
    : view.phase === "outgoing" ? (group ? t.waitingOthers : t.ringing)
    : view.phase === "connecting" ? t.connecting
    : view.reconnecting ? t.reconnecting
    : timer ?? "";

  const openChat = () => {
    setSheet(null);
    setMini(true);
    if (view.conversationId) router.push(`/messages/${view.conversationId}`);
  };

  const mirrorLocal = view.facing === "user" && !view.sharing;
  const fxOn = hasEffects(p.effects);
  const shown = chrome || !videoMode || view.phase !== "active";

  // ---------- layout classes (the same elements move between layouts, so streams never restart) ----------
  // Native video sits under the page: everything over it must let it show through.
  const under = nat && !mini && videoMode;
  useNativeSlots(nat, mini, under);
  const wrap = mini
    ? "pointer-events-none fixed inset-0 z-[90]"
    : `fixed inset-0 z-[80] flex items-center justify-center ${under ? "" : "bg-black/60"} sm:p-6`;
  const panel = mini
    ? `call-vclip pointer-events-auto absolute ${CORNER_MINI[miniCorner]} cursor-pointer overflow-hidden rounded-[22px] bg-[#0E1012] text-white shadow-[0_12px_40px_rgba(0,0,0,.45)] ring-1 ring-white/15 ${videoMode && !gridMode ? "h-[168px] w-[112px] lg:h-[200px] lg:w-[150px]" : "h-[64px] w-[214px]"}`
    : `relative flex h-full w-full flex-col overflow-hidden ${under ? "" : "bg-[#0E1012]"} text-white sm:h-[min(820px,92vh)] sm:max-w-[480px] sm:rounded-[28px] sm:shadow-2xl`;
  const bigVideo = "absolute inset-0 h-full w-full bg-black";
  const tileVideo = mini ? "hidden" : "h-full w-full bg-black";
  const slot = (who: "remote" | "local", cls: string, fit: "cover" | "contain" = "cover") => (
    <div data-native-video={who} data-fit={fit} aria-hidden="true" className={cls.replace("bg-black", "bg-transparent")} />
  );

  return (
    <>
      <div role="dialog" data-call-root aria-modal={!mini} data-covers-bar={mini ? "false" : ""} aria-label={view.video ? t.videoCall : t.voiceCall} className={wrap}>
        <div ref={setPanelRef} className={panel} onClick={mini ? undefined : onStage} title={mini ? t.expand : undefined}>
          {/* Their video fills the screen; mine does before they answer, or after a swap. */}
          {bigRemote && (nat ? slot("remote", bigVideo, view.remoteScreen ? "contain" : "cover") : <FitVideo remote stream={remote} tick={remoteTick} fit={view.remoteScreen ? "contain" : "cover"} className={bigVideo} />)}
          {bigLocal && (nat ? slot("local", bigVideo) : <FitVideo stream={local} tick={localTick} label={t.you} mirrored={mirrorLocal} className={bigVideo} />)}
          {/* Group call: everyone in a grid. Mounted while minimized too: each member's sound plays from it. */}
          {gridMode && group && (
            <div className={mini ? "hidden" : ""}>
              <GroupGrid members={group.members} invited={group.invited} me={p.me} local={local} camOn={view.camOn} micOn={view.micOn} mirrored={mirrorLocal} t={t} nat={nat} />
            </div>
          )}

          {/* Voice call (or their camera off): a soft blur of their photo. */}
          {!videoMode && (
            <>
              {peer?.avatar_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <SmartImg src={peer.avatar_url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-35 blur-3xl" />
              )}
              <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-b from-[#0A7A4A]/35 via-transparent to-black/70" />
            </>
          )}
          {/* Sound always goes through its own element so it plays even with video hidden. */}
          <audio ref={remoteAudio} autoPlay playsInline className="hidden" />

          {mini ? (
            // ---------- minimized ----------
            videoMode && !gridMode ? (
              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/75 to-transparent px-2 pb-1.5 pt-5 text-[11px] font-semibold tabular-nums">
                <span>{status}</span>
                {!view.micOn && <CallIcons.micOff className="h-3.5 w-3.5" />}
              </div>
            ) : (
              <div className="relative flex h-full items-center gap-2.5 px-2.5">
                <Avatar src={(group ? group.members[0]?.peer.avatar_url : peer?.avatar_url) ?? null} name={group ? groupName : peer?.display_name ?? ""} size={42} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold leading-tight">{title}</span>
                  <span className="block text-[12px] tabular-nums text-[#3DD68C]">{status}</span>
                </span>
                <button
                  type="button"
                  aria-label={t.hangup}
                  title={t.hangup}
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onHangup();
                  }}
                  className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E5484D]"
                >
                  <CallIcons.hangup className="h-5 w-5" />
                </button>
              </div>
            )
          ) : (
            <>
              {/* ---------- top: minimize, who, status, chat ---------- */}
              <div
                className={`call-chrome relative z-10 transition-opacity duration-300 ${shown ? "opacity-100" : "pointer-events-none opacity-0"} ${videoMode ? "bg-gradient-to-b from-black/55 to-transparent pb-10" : "flex flex-1 flex-col"}`}
              >
                <div className="flex items-start justify-between px-4 pt-[max(env(safe-area-inset-top),14px)]">
                  {live ? (
                    <button type="button" onClick={() => setMini(true)} aria-label={t.minimize} title={t.minimize} className="press flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-xl">
                      <MoreIcons.minimize className="h-5 w-5" />
                    </button>
                  ) : <span className="h-11 w-11" />}
                  {videoMode && (
                    <div className="min-w-0 flex-1 px-2 text-center">
                      <p className="truncate font-display text-[19px] font-bold leading-tight drop-shadow">{title}</p>
                      {statusLine(false)}
                    </div>
                  )}
                  <div className={gridMode ? "flex gap-2" : "flex flex-col gap-2.5"}>
                    {live && (group || view.phase === "active") ? (
                      <button type="button" onClick={() => setSheet("add")} aria-label={t.addPerson} title={t.addPerson} className="press flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-xl">
                        <MoreIcons.addPerson className="h-5 w-5" />
                      </button>
                    ) : <span className="h-11 w-11" />}
                    {live && view.conversationId && (
                      <button type="button" onClick={openChat} aria-label={t.chat} title={t.chat} className="press flex h-11 w-11 items-center justify-center rounded-full bg-white/15 backdrop-blur-xl">
                        <MoreIcons.chat className="h-5 w-5" />
                      </button>
                    )}
                  </div>
                </div>

                {!videoMode && (
                  <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                    {peer && (
                      <span className="relative mb-5 rounded-full">
                        {(view.phase === "incoming" || view.phase === "outgoing") && <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-white/15 [animation-duration:1.8s]" />}
                        <Avatar src={peer.avatar_url} name={peer.display_name} size={112} className="ring-4 ring-white/10" />
                      </span>
                    )}
                    <p className="font-display text-[28px] font-bold leading-tight">{title}</p>
                    {statusLine(true)}
                  </div>
                )}
              </div>
              {videoMode && <div className="flex-1" />}

              {/* ---------- my video (or theirs, swapped) in a corner ---------- */}
              {(smallLocal || smallRemote) && (
                <div
                  ref={tileRef}
                  data-keep
                  className={`call-chrome call-vclip absolute z-20 ${CORNER_TILE[tileCorner]} aspect-[3/4] w-[108px] touch-none select-none overflow-hidden rounded-[20px] ${nat ? "" : "bg-black"} shadow-[0_10px_30px_rgba(0,0,0,.45)] ring-1 ring-white/20 sm:w-[136px]`}
                >
                  {smallLocal && (nat ? slot("local", tileVideo) : <FitVideo stream={local} tick={localTick} label={t.you} mirrored={mirrorLocal} className={tileVideo} />)}
                  {smallRemote && (nat ? slot("remote", tileVideo) : <FitVideo remote stream={remote} tick={remoteTick} className={tileVideo} />)}
                  {smallLocal && shown && touch && view.phase !== "incoming" && (
                    <div className="absolute right-1.5 top-1.5 flex flex-col gap-1.5">
                      {!view.sharing && (
                        <button type="button" onClick={p.onFlip} aria-label={t.flip} title={t.flip} className="press flex h-9 w-9 items-center justify-center rounded-full bg-black/45 backdrop-blur-md">
                          <CallIcons.flip className="h-[18px] w-[18px]" />
                        </button>
                      )}
                      {!nat && <button type="button" onClick={() => setSheet("effects")} aria-label={t.effects} title={t.effects} className={`press flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-md ${fxOn ? "bg-white text-[#16181C]" : "bg-black/45"}`}>
                        <MoreIcons.sparkles className="h-[18px] w-[18px]" />
                      </button>}
                    </div>
                  )}
                </div>
              )}

              {/* A soft dim behind the open panel, so it never reads on top of their name or photo; a tap closes it. */}
              {(sheet === "more" || sheet === "quality" || sheet === "lock") && <div aria-hidden="true" className="absolute inset-0 z-[15] bg-black/50" />}

              {/* ---------- the "More" panel: reactions + extra actions ---------- */}
              {sheet === "more" && (
                <div data-keep className="absolute inset-x-3 bottom-[calc(max(env(safe-area-inset-bottom),16px)+86px)] z-30 mx-auto max-w-[440px] space-y-2.5">
                  <div className="call-glass rounded-full p-1.5 shadow-xl">
                    <div className="flex items-center gap-1">
                      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]" role="group" aria-label={t.react}>
                        {QUICK_REACTIONS.map((e) => (
                          <button key={e} type="button" onClick={() => react(e)} aria-label={e} className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[28px] transition active:scale-125">
                            {e}
                          </button>
                        ))}
                      </div>
                      <button type="button" onClick={() => setAllEmoji((v) => !v)} aria-label={t.moreReactions} title={t.moreReactions} aria-expanded={allEmoji} className="press ml-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 text-white">
                        <MoreIcons.plus className="h-5 w-5" />
                      </button>
                    </div>
                  </div>
                  {allEmoji ? (
                    <div className="call-glass grid max-h-[40vh] grid-cols-8 gap-1 overflow-y-auto rounded-[26px] p-2 shadow-xl">
                      {MORE_REACTIONS.map((e) => (
                        <button key={e} type="button" onClick={() => react(e)} aria-label={e} className="press flex aspect-square items-center justify-center rounded-xl text-[26px] active:scale-125">
                          {e}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="call-glass overflow-hidden rounded-[26px] py-1.5 text-white shadow-xl">
                      {view.camOn && !nat && (
                        <MenuRow icon={<MoreIcons.sparkles className="h-5 w-5" />} label={t.effects} onClick={() => setSheet("effects")} />
                      )}
                      {floatOk && !nat && !group && showRemoteVideo && view.phase === "active" && (
                        <MenuRow icon={<MoreIcons.minimize className="h-5 w-5" />} label={t.floatWindow} sub={t.floatHint} onClick={() => { floatRemote(); setSheet(null); }} />
                      )}
                      {p.canShare && (
                        <MenuRow icon={<MoreIcons.screen className="h-5 w-5" />} label={view.sharing ? t.stopShare : t.shareScreen} onClick={() => { setSheet(null); p.onShare(); }} />
                      )}
                      {p.audio?.micMode && (
                        <MenuRow icon={<MoreIcons.micMode className="h-5 w-5" />} label={t.micMode} sub={t.micModes[p.audio.micMode]} onClick={() => { setSheet(null); p.onMicModes(); }} />
                      )}
                      {p.audio?.external && (
                        <MenuRow icon={<MoreIcons.output className="h-5 w-5" />} label={t.audioOut} sub={p.audio.output} onClick={() => { setSheet(null); p.onAudioOut(); }} />
                      )}
                      {view.phase === "active" && (
                        <MenuRow icon={<Bars level={quality.level} />} label={t.quality} sub={quality.level === 1 ? t.qPoor : quality.level === 2 ? t.qFair : quality.level === 3 ? t.qGood : undefined} onClick={() => setSheet("quality")} />
                      )}
                      <MenuRow icon={<MoreIcons.lock className="h-5 w-5" />} label={t.encrypted} onClick={() => setSheet("lock")} />
                    </div>
                  )}
                </div>
              )}

              {(sheet === "quality" || sheet === "lock") && (
                <div data-keep className="call-glass absolute inset-x-3 bottom-[calc(max(env(safe-area-inset-bottom),16px)+86px)] z-30 mx-auto max-w-[440px] rounded-[26px] p-5 text-white shadow-xl">
                  {sheet === "lock" ? (
                    <>
                      <p className="flex items-center gap-2 text-[16px] font-semibold"><MoreIcons.lock className="h-5 w-5" />{t.encrypted}</p>
                      <p className="mt-2 text-[14px] leading-relaxed text-white/85">{t.encryptedBody}</p>
                    </>
                  ) : (
                    <>
                      <p className="flex items-center gap-2.5 text-[16px] font-semibold"><Bars level={quality.level} />{quality.level === 1 ? t.qPoor : quality.level === 2 ? t.qFair : t.qGood}</p>
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[14px]">
                        <dt className="text-white/70">{t.qDelay}</dt><dd className="text-right tabular-nums">{quality.stats?.rtt != null ? `${quality.stats.rtt} ms` : "–"}</dd>
                        <dt className="text-white/70">{t.qLoss}</dt><dd className="text-right tabular-nums">{`${quality.loss.toFixed(1)} %`}</dd>
                        {quality.stats?.width ? <><dt className="text-white/70">{t.qVideo}</dt><dd className="text-right tabular-nums">{`${quality.stats.width}×${quality.stats.height}${quality.stats.fps ? ` · ${quality.stats.fps} i/s` : ""}`}</dd></> : null}
                        {quality.stats?.outKbps ? <><dt className="text-white/70">{t.qSpeed}</dt><dd className="text-right tabular-nums">{quality.stats.outKbps >= 1000 ? `${(quality.stats.outKbps / 1000).toFixed(1)} Mb/s` : `${quality.stats.outKbps} kb/s`}</dd></> : null}
                      </dl>
                    </>
                  )}
                </div>
              )}

              {sheet === "add" && (
                <AddPersonSheet
                  t={t}
                  exclude={[...(group?.members.map((m) => m.peer.id) ?? []), ...(group?.invited.map((x) => x.id) ?? []), ...(peer && !group ? [peer.id] : [])]}
                  onAdd={p.onAddPerson}
                  onClose={() => setSheet(null)}
                />
              )}

              {view.sharing && (
                <p className="absolute left-1/2 top-[calc(max(env(safe-area-inset-top),14px)+70px)] z-10 -translate-x-1/2 rounded-full bg-[#E5484D] px-3 py-1 text-[13px] font-semibold">{t.sharing}</p>
              )}

              {/* ---------- bottom controls ---------- */}
              <div className={`call-chrome relative z-20 px-4 pb-[max(env(safe-area-inset-bottom),20px)] pt-6 transition-opacity duration-300 ${shown || sheet ? "opacity-100" : "pointer-events-none opacity-0"} ${videoMode ? "" : "bg-gradient-to-t from-black/50 to-transparent"}`}>
                {view.phase === "incoming" ? (
                  <div className="flex items-start justify-around pb-4">
                    <Big label={t.decline} onClick={p.onDecline} tone="red"><CallIcons.hangup className="h-8 w-8" /></Big>
                    <Big label={t.accept} onClick={p.onAccept} tone="green">
                      {view.video ? <CallIcons.video className="h-8 w-8" /> : <CallIcons.phone className="h-8 w-8" />}
                    </Big>
                  </div>
                ) : view.phase === "ended" ? (
                  <div className="h-[78px]" />
                ) : (
                  <div className="call-glass mx-auto flex max-w-[420px] items-center justify-between gap-1.5 rounded-full p-2 shadow-2xl">
                    <Ctl label={t.more} onClick={() => { setAllEmoji(false); setSheet((s) => (s === "more" ? null : "more")); }} on={sheet === "more"} pressed={sheet === "more"}>
                      <MoreIcons.dots className="h-6 w-6" />
                    </Ctl>
                    {p.audio && (
                      <Ctl label={t.speaker} onClick={p.onSpeaker} on={p.audio.speaker} pressed={p.audio.speaker}>
                        <MoreIcons.speaker className="h-6 w-6" />
                      </Ctl>
                    )}
                    <Ctl label={view.camOn ? t.camOff : t.camOn} onClick={p.onCam} on={view.camOn} pressed={view.camOn}>
                      {view.camOn ? <CallIcons.video /> : <CallIcons.videoOff />}
                    </Ctl>
                    <Ctl label={view.micOn ? t.mute : t.unmute} onClick={p.onMic} on={!view.micOn} pressed={!view.micOn}>
                      {view.micOn ? <CallIcons.mic /> : <CallIcons.micOff />}
                    </Ctl>
                    <Ctl label={t.hangup} onClick={p.onHangup} red>
                      <CallIcons.hangup className="h-7 w-7" />
                    </Ctl>
                  </div>
                )}
              </div>

              {sheet === "effects" && (
                <div data-keep>
                  <EffectsPanel
                    t={t}
                    stream={local}
                    mirrored={mirrorLocal}
                    state={p.effects}
                    status={p.effectsStatus}
                    onChange={p.onEffects}
                    onPhoto={p.onPhoto}
                    onFlip={p.onFlip}
                    canFlip={touch && !view.sharing}
                    onClose={() => setSheet(null)}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>
      <ReactionsLayer items={p.reactions} label={peer?.display_name ?? ""} />
    </>
  );

  function statusLine(big: boolean) {
    return (
      <p className={`mt-1 flex items-center justify-center gap-1.5 tabular-nums text-white/80 ${big ? "text-[15px]" : "text-[14px] drop-shadow"}`} aria-live="polite">
        {view.phase === "active" && !view.reconnecting && (
          <button type="button" onClick={() => setSheet("lock")} aria-label={t.encrypted} title={t.encrypted} className="inline-flex">
            <MoreIcons.lock className="h-3.5 w-3.5 text-white/70" />
          </button>
        )}
        <span>{status}</span>
        {view.phase === "active" && (
          <button type="button" onClick={() => setSheet("quality")} aria-label={t.quality} title={t.quality} className="inline-flex pl-0.5">
            <Bars level={quality.level} />
          </button>
        )}
        {view.phase === "active" && (!view.remoteMic || (view.video && !view.remoteCam)) && (
          <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-black/35 px-2 py-0.5 text-[12px]">
            {view.video && view.remoteAway ? <><CallIcons.videoOff className="h-3.5 w-3.5" />{t.awayRemote}</> : !view.remoteMic ? <><CallIcons.micOff className="h-3.5 w-3.5" />{t.mutedRemote}</> : <><CallIcons.videoOff className="h-3.5 w-3.5" />{t.camOffRemote}</>}
          </span>
        )}
      </p>
    );
  }
}

function MenuRow({ icon, label, sub, onClick }: { icon: React.ReactNode; label: string; sub?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="tap-row flex w-full items-center gap-3.5 px-4 py-2.5 text-left">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] leading-tight">{label}</span>
        {sub && <span className="block truncate text-[13px] text-white/60">{sub}</span>}
      </span>
    </button>
  );
}

type PipVideo = HTMLVideoElement & { webkitSupportsPresentationMode?: (m: string) => boolean; webkitSetPresentationMode?: (m: string) => void };

/**
 * Whether to offer the floating window: computers only (Chrome, Edge, Safari on a Mac). On iPhone
 * and in the apps the system window cannot play a call's live video (it showed a grey window with a
 * spinner that stayed after hanging up), so it is not offered there.
 */
function canFloat(): boolean {
  if (typeof document === "undefined") return false;
  if (/PolitiqueApp\//.test(navigator.userAgent) || window.matchMedia("(pointer: coarse)").matches || /iPhone|iPad|Android/.test(navigator.userAgent)) return false;
  if ((document as Document & { pictureInPictureEnabled?: boolean }).pictureInPictureEnabled) return true;
  const v = document.createElement("video") as PipVideo;
  return typeof v.webkitSupportsPresentationMode === "function" && v.webkitSupportsPresentationMode("picture-in-picture");
}

/**
 * The other person's video in the system's floating window, which stays over other apps. Must run
 * from a tap: iPhone refuses it otherwise (so it cannot start by itself when the app is left).
 */
function floatRemote() {
  const v = document.querySelector<PipVideo>("video[data-remote]");
  if (!v) return;
  // Our own players refuse it by default (so the system never floats one by itself).
  v.disablePictureInPicture = false;
  const back = () => {
    v.disablePictureInPicture = true;
    v.removeEventListener("leavepictureinpicture", back);
  };
  v.addEventListener("leavepictureinpicture", back);
  if (typeof v.requestPictureInPicture === "function") {
    v.requestPictureInPicture().catch(() => back());
  } else {
    v.webkitSetPresentationMode?.("picture-in-picture");
  }
}

/** Closes the floating window (call over, their video gone). */
function leaveFloat() {
  if (typeof document === "undefined") return;
  const d = document as Document & { pictureInPictureElement?: Element | null; exitPictureInPicture?: () => Promise<void> };
  if (d.pictureInPictureElement) void d.exitPictureInPicture?.().catch(() => {});
  document.querySelectorAll<PipVideo & { webkitPresentationMode?: string }>("video").forEach((v) => {
    if (v.webkitPresentationMode === "picture-in-picture") v.webkitSetPresentationMode?.("inline");
  });
}
