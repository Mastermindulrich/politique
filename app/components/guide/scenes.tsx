"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { AppleMark, GoogleMark } from "@/app/(auth)/oauth-buttons";
import { CallIcons, MoreIcons } from "../call/call-parts";
import { I } from "../ui/icons";
import { castPhoto, guidePhoto, type GuidePhotoId } from "@/lib/guide-photos";
import { AppIcon, At, type Cam, Confetti, Emoji, Face, FINGER, FingerDot, Person, Phone, Snap, StatusBar, timeline, useFinger, usePlay } from "./sim";

/**
 * The films played in the guides. Each one is a drawn phone showing a simplified copy of a real
 * POLITIQUE screen, with a finger tapping through it and text typing itself. Positions are in the
 * drawn screen's points (202 × 432); what the finger aims at is placed with <At> from the same
 * numbers, so the two cannot drift apart.
 *
 * The people (Awa, Yao, Aya, Moussa...) are made up and drawn: never a real face.
 */

export type SceneProps = { fr: boolean; paused: boolean; onLength?: (ms: number) => void };

const EASE = "cubic-bezier(.2,.8,.2,1)";

// ------------------------------------------------------------------------------------------------
// The call screen, as in app/components/call/call-screen.tsx
// ------------------------------------------------------------------------------------------------

/** Bottom capsule: ⋯, speaker, camera, microphone, hang up. */
const CTL_Y = 398;
const CTL_X = [27, 64, 101, 138, 175];
/** The ⋯ panel: a row of reactions, then the menu. */
const EMO_Y = 220;
const EMO_X = [22, 48, 75, 101, 127, 154, 180];
const ROW_Y = [260, 284, 308, 332, 356];
const QUICK: [string, string][] = [["👍", "1f44d"], ["❤️", "2764-fe0f"], ["😂", "1f602"], ["😮", "1f62e"], ["😢", "1f622"], ["🙏", "1f64f"]];
/** Top corners, and the two round buttons on my own picture. */
const MINI = { x: 22, y: 46 };
const ADD = { x: 180, y: 46 };
const TILE = { x: 142, y: 62, w: 50, h: 66 };
const FX = { x: 182, y: 92 };

type Bg = "room" | "blurLight" | "blur" | "studio" | "flag" | "sunset";
const BG_FILL: Partial<Record<Bg, string>> = {
  studio: "radial-gradient(circle at 50% 35%, #4a4f57, #16181c 75%)",
  flag: "linear-gradient(90deg, #f77f00 0 33%, #f5f5f0 33% 66%, #009e60 66%)",
  sunset: "linear-gradient(#ff9a5a, #f25f5c 45%, #3d2c6e)",
};

/** What is behind the person: a living room, or one of the call's backgrounds. */
function Backdrop({ bg = "room", tone = 0 }: { bg?: Bg; tone?: number }) {
  const fill = BG_FILL[bg];
  if (fill) return <div className="absolute inset-0" style={{ background: fill }} />;
  const walls = ["linear-gradient(180deg,#6b4a30 0%,#4a301e 62%,#2c1b10 100%)", "linear-gradient(180deg,#3d5a6b 0%,#2a3f4c 62%,#17232b 100%)", "linear-gradient(180deg,#5c5a3a 0%,#403e26 62%,#232214 100%)", "linear-gradient(180deg,#5a3d5c 0%,#3d2a40 62%,#211724 100%)"];
  const soft = bg === "blur" ? 9 : bg === "blurLight" ? 4 : 0;
  return (
    <div className="absolute inset-0" style={{ background: walls[tone % 4], filter: soft ? `blur(${soft}px)` : "none", transform: soft ? "scale(1.12)" : "none", transition: "filter .5s ease, transform .5s ease" }}>
      <div className="absolute left-[9%] top-[14%] h-[30%] w-[36%] rounded-[4px]" style={{ background: "linear-gradient(180deg,#a9dcff,#ffe6b8)", boxShadow: "inset 0 0 0 3px rgba(40,24,14,.8)" }}>
        <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 bg-[#28180e]/80" />
        <div className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 bg-[#28180e]/80" />
      </div>
      <div className="absolute right-[6%] top-[36%] h-[3px] w-[36%] bg-[#1d110a]" />
      <div className="absolute right-[10%] top-[29.5%] h-[6.5%] w-[6%] rounded-sm bg-[#0A7A4A]" />
      <div className="absolute right-[18%] top-[31%] h-[5%] w-[5%] rounded-sm bg-[#F07C00]" />
      <div className="absolute right-[25%] top-[28%] h-[8%] w-[4%] rounded-sm bg-[#efe6d2]" />
      <div className="absolute right-[34%] top-[32%] h-[4%] w-[5%] rounded-full bg-[#c9584c]" />
    </div>
  );
}

/** A front camera's look over a photo: a little grain and darker corners. */
function Lens() {
  return (
    <>
      <span aria-hidden="true" className="gx-grain" />
      <span aria-hidden="true" className="gx-vignette" />
    </>
  );
}

/**
 * Someone's video from a photo. The person, cut out, sways and leans a little in front of their
 * room while the whole frame drifts like a hand-held phone and the exposure breathes, as a real
 * front camera does. `seed` keeps two feeds from moving in step.
 */
function Feed({ who, pos, seed = 0 }: { who: string; pos?: string; seed?: number }) {
  const pic = castPhoto(who);
  if (!pic) return null;
  return (
    <div className="absolute inset-0 overflow-hidden">
      <div className="gx-live absolute inset-0" style={{ animationDelay: `${-seed * 1.7}s` }}>
        <Snap src={pic[0]} pos={pos} />
        {pic[2] && <Snap src={pic[2]} pos={pos} className="gx-head" style={{ animationDelay: `${-seed * 2.3}s`, animationDuration: `${5.2 + (seed % 3) * 0.9}s` }} />}
      </div>
      <span aria-hidden="true" className="gx-expo" style={{ animationDelay: `${-seed * 3.1}s` }} />
      <Lens />
    </div>
  );
}

/** Their video, full screen: the photo of the person when it has been made, else the drawing. */
function Stage({ who = "Awa", look = 0, shirt = "#0A7A4A", bg, filter = "none", face, tone = 0 }: { who?: string; look?: number; shirt?: string; bg?: Bg; filter?: string; face?: "none" | "crown" | "shades"; tone?: number }) {
  const pic = castPhoto(who);
  return (
    <div className="absolute inset-0 overflow-hidden bg-black" style={{ filter, transition: "filter .5s ease" }}>
      {pic ? (
        <Feed who={who} />
      ) : (
        <>
          <Backdrop bg={bg} tone={tone} />
          <Person look={look} shirt={shirt} face={face} className="absolute -bottom-[10px] left-1/2 h-[312px] w-[230px] -translate-x-1/2" />
        </>
      )}
      <div className="absolute inset-x-0 top-0 h-[90px]" style={{ background: "linear-gradient(180deg,rgba(0,0,0,.55),transparent)" }} />
    </div>
  );
}

/** My own picture, in its corner, with the camera-flip and effects buttons. */
function SelfTile({ buttons = true, hot = false, filter = "none" }: { buttons?: boolean; hot?: boolean; filter?: string }) {
  return (
    <div className="absolute z-[5] overflow-hidden rounded-[10px] bg-black shadow-[0_6px_16px_rgba(0,0,0,.45)] ring-1 ring-white/25" style={{ left: TILE.x, top: TILE.y, width: TILE.w, height: TILE.h, filter }}>
      {castPhoto("") ? (
        <Feed who="" pos="50% 36%" seed={2} />
      ) : (
        <>
          <Backdrop tone={1} />
          <Person look={1} shirt="#F07C00" className="absolute -bottom-[3px] left-1/2 h-[62px] w-[46px] -translate-x-1/2" />
        </>
      )}
      {buttons && (
        <>
          <span className="absolute right-[3px] top-[3px] flex h-[15px] w-[15px] items-center justify-center rounded-full bg-black/45 text-white"><CallIcons.flip className="h-[9px] w-[9px]" /></span>
          <span className={`absolute right-[3px] top-[22px] flex h-[15px] w-[15px] items-center justify-center rounded-full transition-colors ${hot ? "bg-white text-[#16181C]" : "bg-black/45 text-white"}`}><MoreIcons.sparkles className="h-[9px] w-[9px]" /></span>
        </>
      )}
    </div>
  );
}

function CallTop({ title, status, show = true, add = true }: { title: string; status: string; show?: boolean; add?: boolean }) {
  return (
    <div className="absolute inset-0 z-10 text-white transition-opacity duration-300" style={{ opacity: show ? 1 : 0, pointerEvents: "none" }}>
      <At {...MINI} w={22} className="rounded-full bg-white/15 backdrop-blur"><MoreIcons.minimize className="h-[11px] w-[11px]" /></At>
      <div className="absolute inset-x-[38px] top-[36px] text-center" style={{ textShadow: "0 1px 6px rgba(0,0,0,.6)" }}>
        <p className="truncate font-display text-[12.5px] font-bold leading-tight">{title}</p>
        <p className="truncate text-[9px] font-medium tabular-nums text-white/90">{status}</p>
      </div>
      {add && <At {...ADD} w={22} className="rounded-full bg-white/15 backdrop-blur"><MoreIcons.addPerson className="h-[11px] w-[11px]" /></At>}
    </div>
  );
}

function CallControls({ show = true, more = false }: { show?: boolean; more?: boolean }) {
  const cell = "rounded-full transition-colors";
  return (
    <div className="absolute inset-0 z-20 transition-all duration-300" style={{ opacity: show ? 1 : 0, transform: show ? "none" : "translateY(14px)", pointerEvents: "none" }}>
      <span className="absolute rounded-full" style={{ left: 9, top: 380, width: 184, height: 36, background: "rgba(20,22,26,.5)", backdropFilter: "blur(14px)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,.14), 0 10px 24px rgba(0,0,0,.35)" }} />
      <At x={CTL_X[0]} y={CTL_Y} w={28} className={`${cell} ${more ? "bg-white text-[#16181C]" : "bg-white/15 text-white"}`}><MoreIcons.dots className="h-[13px] w-[13px]" /></At>
      <At x={CTL_X[1]} y={CTL_Y} w={28} className={`${cell} bg-white/15 text-white`}><MoreIcons.speaker className="h-[13px] w-[13px]" /></At>
      <At x={CTL_X[2]} y={CTL_Y} w={28} className={`${cell} bg-white text-[#16181C]`}><CallIcons.video className="h-[13px] w-[13px]" /></At>
      <At x={CTL_X[3]} y={CTL_Y} w={28} className={`${cell} bg-white/15 text-white`}><CallIcons.mic className="h-[13px] w-[13px]" /></At>
      <At x={CTL_X[4]} y={CTL_Y} w={28} className={`${cell} bg-[#E5484D] text-white`}><CallIcons.hangup className="h-[14px] w-[14px]" /></At>
    </div>
  );
}

const glass: React.CSSProperties = { background: "rgba(20,22,26,.62)", backdropFilter: "blur(16px) saturate(1.6)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,.14), 0 12px 30px rgba(0,0,0,.4)" };

/** The ⋯ panel: reactions on top, then Effets, Fenêtre flottante, Mode micro, Qualité, Chiffré. */
function MorePanel({ open, fr, hot = -1, picked = -1 }: { open: boolean; fr: boolean; hot?: number; picked?: number }) {
  const rows: [React.ReactNode, string, string?][] = [
    [<MoreIcons.sparkles key="i" className="h-[11px] w-[11px]" />, fr ? "Effets" : "Effects"],
    [<MoreIcons.minimize key="i" className="h-[11px] w-[11px]" />, fr ? "Fenêtre flottante" : "Floating window"],
    [<MoreIcons.micMode key="i" className="h-[11px] w-[11px]" />, fr ? "Mode micro" : "Mic mode", fr ? "Isolation de la voix" : "Voice isolation"],
    [<MoreIcons.chart key="i" className="h-[11px] w-[11px]" />, fr ? "Qualité de l'appel" : "Call quality", fr ? "Bonne connexion" : "Good connection"],
    [<MoreIcons.lock key="i" className="h-[11px] w-[11px]" />, fr ? "Chiffré de bout en bout" : "End-to-end encrypted"],
  ];
  return (
    <div className="absolute inset-0 z-30 text-white transition-all duration-300" style={{ opacity: open ? 1 : 0, transform: open ? "none" : "translateY(16px) scale(.97)", transformOrigin: "50% 100%", transitionTimingFunction: EASE, pointerEvents: "none" }}>
      <span className="absolute rounded-full" style={{ left: 9, top: EMO_Y - 16, width: 184, height: 32, ...glass }} />
      {QUICK.map(([e], i) => (
        <At key={e} x={EMO_X[i]} y={EMO_Y} w={24} className="text-[15px] leading-none transition-transform duration-200" style={{ transform: picked === i ? "scale(1.45)" : "none" }}>{e}</At>
      ))}
      <At x={EMO_X[6]} y={EMO_Y} w={20} className="rounded-full bg-white/15"><MoreIcons.plus className="h-[10px] w-[10px]" /></At>
      <span className="absolute rounded-[14px]" style={{ left: 9, top: ROW_Y[0] - 16, width: 184, height: 128, ...glass }} />
      {rows.map(([icon, label, sub], i) => (
        <At key={label} x={101} y={ROW_Y[i]} w={176} h={22} className={`!justify-start gap-2 rounded-[9px] px-2 transition-colors duration-200 ${hot === i ? "bg-white/20" : ""}`}>
          {icon}
          <span className="min-w-0 flex-1 truncate text-[10px] font-semibold">{label}</span>
          {sub && <span className="flex-none text-[8px] text-white/65">{sub}</span>}
        </At>
      ))}
    </div>
  );
}

type Floating = { id: number; code: string; x: number; y: number };

/** Reactions rising over the call. */
function Floats({ items, onGone }: { items: Floating[]; onGone: (id: number) => void }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {items.map((it) => (
        <span key={it.id} className="gx-float" onAnimationEnd={() => onGone(it.id)} style={{ left: it.x - 22, top: it.y - 22, bottom: "auto", animationIterationCount: 1, animationFillMode: "forwards", ["--dx" as string]: `${((it.id * 37) % 40) - 20}px`, ["--rot" as string]: `${((it.id * 53) % 30) - 15}deg`, ["--rise" as string]: `${it.y - 60}px` } as React.CSSProperties}>
          <Emoji code={it.code} size={44} />
        </span>
      ))}
    </div>
  );
}

function useFloats() {
  const [items, setItems] = useState<Floating[]>([]);
  const n = useRef(0);
  return {
    items,
    fire: (code: string, x: number, y: number) => setItems((l) => [...l, { id: ++n.current, code, x, y }]),
    gone: (id: number) => setItems((l) => l.filter((x) => x.id !== id)),
    clear: () => setItems([]),
  };
}

/** The call's clock: counts while the call is shown and the film is not held. */
function useClock(on: boolean, paused: boolean, from = 0) {
  const [s, setS] = useState(from);
  useEffect(() => {
    if (!on) return setS(from);
    if (paused) return;
    const id = window.setInterval(() => setS((v) => v + 1), 1000);
    return () => window.clearInterval(id);
  }, [on, paused, from]);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ------------------------------------------------------------------------------------------------
// Other shared screens
// ------------------------------------------------------------------------------------------------

function HomeScreen({ us = -1, children }: { us?: number; children?: React.ReactNode }) {
  return (
    <div className="absolute inset-0" style={{ background: "linear-gradient(165deg,#1f7a56 0%,#0e3324 55%,#3a2208 100%)" }}>
      {children}
      <div className="absolute inset-x-[14px] bottom-[62px] grid grid-cols-4 gap-x-[14px] gap-y-[14px]">
        {Array.from({ length: 12 }).map((_, i) => (i === us ? <AppIcon key={i} size={33} /> : <i key={i} className="block h-[33px] w-[33px] rounded-[9px]" style={{ background: ["rgba(255,255,255,.22)", "rgba(240,124,0,.5)", "rgba(111,182,255,.5)", "rgba(255,255,255,.3)", "rgba(200,107,255,.45)", "rgba(61,220,151,.45)"][i % 6] }} />))}
      </div>
      <div className="absolute inset-x-[10px] bottom-[10px] flex h-[44px] items-center justify-around rounded-[16px] bg-white/20 backdrop-blur">
        {[0, 1, 2, 3].map((i) => <i key={i} className="block h-[30px] w-[30px] rounded-[8px]" style={{ background: ["#34c759", "#3b82f6", "#f5f5f0", "#facc15"][i] }} />)}
      </div>
    </div>
  );
}

function Toast({ show, children }: { show: boolean; children: React.ReactNode }) {
  return (
    <div className="absolute inset-x-5 top-10 z-40 flex items-center justify-center gap-1.5 rounded-full bg-[#16181c] px-3 py-2 text-[10.5px] font-bold text-white shadow-lg transition-all duration-500" style={{ opacity: show ? 1 : 0, transform: show ? "none" : "translateY(-16px) scale(.9)", transitionTimingFunction: EASE }}>
      {children}
    </div>
  );
}

const SHOTS = [["#f2a14a", "#7a3b12"], ["#3a8f6a", "#0b3b28"], ["#6fb6ff", "#1e3a8a"], ["#ffd29b", "#c46a22"], ["#c86bff", "#4c1d95"], ["#3ddc97", "#0A7A4A"], ["#ff8a8a", "#9f1239"], ["#9fd3ff", "#0e7490"], ["#ffe2b0", "#b45309"], ["#a3e635", "#3f6212"], ["#fca5a5", "#7f1d1d"], ["#93c5fd", "#1e40af"], ["#fde68a", "#a16207"], ["#86efac", "#166534"], ["#f0abfc", "#86198f"]];

/**
 * A photo in a gallery or a post: the real one when it has been made, else drawn. The first is a
 * sunset over the lagoon, the second the bridge, the fourth the market; the others fill the photo
 * grid from the same few pictures, some of them mirrored.
 */
const SHOT_PHOTO: Record<number, GuidePhotoId> = { 0: "photo-lagune", 1: "photo-pont", 3: "photo-marche" };
const GALLERY: GuidePhotoId[] = ["photo-alloco", "photo-plage", "photo-nid-de-poule", "photo-marche", "photo-pont", "photo-lagune"];

export function Shot({ i, className = "", style }: { i: number; className?: string; style?: React.CSSProperties }) {
  const src = guidePhoto(SHOT_PHOTO[i] ?? GALLERY[i % GALLERY.length]);
  if (src)
    return (
      <span className={`relative block overflow-hidden bg-[#222] ${className}`} style={style}>
        <Snap src={src} style={i >= 6 && !SHOT_PHOTO[i] ? { transform: "scaleX(-1) scale(1.3)" } : undefined} />
      </span>
    );
  return (
    <span className={`relative block overflow-hidden ${className}`} style={{ background: `linear-gradient(170deg, ${SHOTS[i % SHOTS.length][0]}, ${SHOTS[i % SHOTS.length][1]})`, ...style }}>
      {i === 0 && (
        <>
          <span className="absolute left-1/2 top-[42%] aspect-square w-[26%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#fff1cf]" style={{ boxShadow: "0 0 18px 6px rgba(255,196,107,.8)" }} />
          <span className="absolute inset-x-0 bottom-0 h-[42%]" style={{ background: "linear-gradient(180deg,#b3541c,#2b1206)" }} />
          <span className="absolute bottom-[22%] left-[38%] h-[2px] w-[24%] rounded bg-[#ffd9a0]/80" />
          <span className="absolute bottom-[12%] left-[30%] h-[2px] w-[40%] rounded bg-[#ffd9a0]/50" />
        </>
      )}
    </span>
  );
}

/** The phone's composer, with the text being typed. */
function ComposeSheet({ fr, open, text, photo = false, top = 0 }: { fr: boolean; open: boolean; text: string; photo?: boolean; top?: number }) {
  return (
    <div className="absolute inset-x-0 bottom-0 z-20 bg-white px-3 pt-3 text-[#16181c] shadow-2xl transition-transform duration-500" style={{ top, borderRadius: top ? "20px 20px 0 0" : 0, paddingTop: top ? 12 : 40, transform: open ? "none" : "translateY(105%)", transitionTimingFunction: EASE }}>
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-[#16181c]">{fr ? "Annuler" : "Cancel"}</span>
        {top > 0 && <span className="flex items-center gap-1"><AppIcon size={13} /><b className="text-[10.5px]">POLITIQUE</b></span>}
        <span className={`rounded-full px-3 py-1 text-[10.5px] font-bold text-white transition-colors ${text.length > 10 ? "bg-[#0A7A4A]" : "bg-[#0A7A4A]/40"}`}>{fr ? "Publier" : "Post"}</span>
      </div>
      <div className="mt-3 flex gap-2">
        <Face name="Awa Traoré" size={26} photo />
        <p className="min-h-[40px] flex-1 text-[12px] leading-snug">{text}<span className="gx-caret" /></p>
      </div>
      {photo && <Shot i={0} className="ml-[34px] mt-2 h-[104px] rounded-[14px]" />}
      <div className="absolute inset-x-3 bottom-4 flex gap-3.5 text-[#0A7A4A]"><I.image className="h-[18px] w-[18px]" /><I.poll className="h-[18px] w-[18px]" /><I.pin className="h-[18px] w-[18px]" /></div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// 1. Hero
// ------------------------------------------------------------------------------------------------

export function HeroScene() {
  const v = (o: Record<string, string>) => o as React.CSSProperties;
  return (
    <div className="relative flex h-[300px] w-[300px] items-center justify-center">
      <div className="gx-ring" style={v({ "--at": "0s" })} />
      <div className="gx-ring" style={v({ "--at": "1.2s" })} />
      <div className="gx-ring" style={v({ "--at": "2.4s" })} />
      <div className="gx-orbit" style={v({ "--d": "11s" })}><i style={v({ "--r": "112px", "--c": "#F07C00" })} /></div>
      <div className="gx-orbit" style={{ ...v({ "--d": "16s" }), animationDirection: "reverse" }}><i style={v({ "--r": "140px", "--c": "#3ddc97" })} /></div>
      <div className="gx-orbit" style={v({ "--d": "21s" })}><i style={v({ "--r": "86px", "--c": "#ffffff" })} /></div>
      <div className="gx-pop relative" style={v({ "--at": ".15s" })}>
        <AppIcon size={112} style={{ boxShadow: "0 30px 80px rgba(240,124,0,.35), 0 0 0 1px rgba(255,255,255,.2)" }} />
        <Emoji code="2728" size={56} className="absolute -right-9 -top-9" />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// 2. The paged widget
// ------------------------------------------------------------------------------------------------

const W_NEXT = { x: 168, y: 54 };
const W_PREV = { x: 142, y: 54 };

export function WidgetScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [page, setPage] = useState(0);
  usePlay(
    () => {
      const tl = timeline().wait(900);
      for (let p = 1; p <= 5; p++) tl.tap(setF, W_NEXT.x, W_NEXT.y, () => setPage(p), { glide: p === 1 ? 560 : 120 }).wait(1150);
      return tl.tap(setF, W_PREV.x, W_PREV.y, () => setPage(4), { glide: 300 }).wait(900).hide(setF).end(700);
    },
    () => { setPage(0); setF(FINGER); },
    paused,
    onLength,
  );
  const pages = widgetPages(fr);
  return (
    <Phone>
      <HomeScreen us={5} />
      <StatusBar />
      <div className="absolute left-[12px] top-[34px] h-[178px] w-[178px] overflow-hidden rounded-[22px] bg-white/95 text-[#16181c] shadow-xl">
        <div className="absolute left-[12px] top-[11px] flex items-center gap-1.5">
          <AppIcon size={14} />
          <span className="w-[86px] truncate text-[9.5px] font-bold uppercase tracking-wide text-[#0A7A4A]">{pages[page].title}</span>
        </div>
        <At x={W_PREV.x - 12} y={W_PREV.y - 34} w={20} className="rounded-full bg-[#f1efe9] text-[13px] font-bold leading-none">‹</At>
        <At x={W_NEXT.x - 12} y={W_NEXT.y - 34} w={20} className="rounded-full bg-[#f1efe9] text-[13px] font-bold leading-none">›</At>
        <div className="absolute left-0 top-[36px] flex h-[118px] transition-transform duration-500" style={{ width: "600%", transform: `translateX(-${(page * 100) / 6}%)`, transitionTimingFunction: "cubic-bezier(.7,0,.2,1)" }}>
          {pages.map((p) => (
            <div key={p.title} className="px-3 pt-1" style={{ width: `${100 / 6}%` }}>{p.body}</div>
          ))}
        </div>
        <div className="gx-dots absolute bottom-2.5 left-1/2 -translate-x-1/2">{pages.map((p, i) => <i key={p.title} className={i === page ? "on" : ""} style={{ transition: "all .3s" }} />)}</div>
      </div>
      <FingerDot f={f} />
    </Phone>
  );
}

function Line({ a, b, tone = "#16181c" }: { a: string; b: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-[3px] text-[11px]">
      <span className="truncate font-semibold">{a}</span>
      <span className="flex-none font-bold tabular-nums" style={{ color: tone }}>{b}</span>
    </div>
  );
}

function widgetPages(fr: boolean) {
  return [
    {
      title: fr ? "Ma commune" : "My commune",
      body: (
        <>
          <p className="text-[18px] font-extrabold leading-tight">Cocody</p>
          <Line a={fr ? "Alertes" : "Alerts"} b="2" tone="#F07C00" />
          <Line a={fr ? "Pharmacies de garde" : "On-duty pharmacies"} b="5" tone="#0A7A4A" />
          <Line a={fr ? "Prochaine échéance" : "Next deadline"} b={fr ? "42 j" : "42 d"} />
        </>
      ),
    },
    {
      title: fr ? "Alertes" : "Alerts",
      body: (
        <>
          <p className="flex items-center gap-1 text-[12px] font-extrabold text-[#F07C00]"><I.alert className="h-3.5 w-3.5" />{fr ? "Coupure d'eau" : "Water cut"}</p>
          <p className="text-[10.5px] text-[#5b6168]">{fr ? "Riviera 2 · demain 8 h – 14 h" : "Riviera 2 · tomorrow 8 am – 2 pm"}</p>
          <p className="mt-2 flex items-center gap-1 text-[12px] font-extrabold"><I.alert className="h-3.5 w-3.5" />{fr ? "Route en travaux" : "Roadworks"}</p>
          <p className="text-[10.5px] text-[#5b6168]">{fr ? "Bd Latrille · jusqu'à vendredi" : "Bd Latrille · until Friday"}</p>
        </>
      ),
    },
    {
      title: fr ? "De garde" : "On duty",
      body: (
        <>
          {["Pharmacie des Lagunes", "Pharmacie Saint-Jean", "Pharmacie du Golf"].map((n) => (
            <div key={n} className="flex items-center gap-1.5 py-[5px] text-[11px] font-semibold">
              <I.cross className="h-3.5 w-3.5 flex-none text-[#0A7A4A]" />
              <span className="min-w-0 flex-1 truncate">{n}</span>
              <I.phone className="h-3 w-3 flex-none text-[#0A7A4A]" />
            </div>
          ))}
        </>
      ),
    },
    {
      title: fr ? "Prix officiels" : "Official prices",
      body: (
        <>
          <Line a="Super" b="875 F" tone="#F07C00" />
          <Line a="Gasoil" b="715 F" tone="#F07C00" />
          <Line a={fr ? "Gaz 12,5 kg" : "Gas 12.5 kg"} b="5 200 F" tone="#F07C00" />
          <p className="mt-1 text-[9.5px] text-[#5b6168]">{fr ? "Prix fixés par l'État, ce mois-ci" : "Set by the State, this month"}</p>
        </>
      ),
    },
    {
      title: fr ? "Vos élus" : "Your officials",
      body: (
        <>
          {([["Fanta Cissé", fr ? "Députée" : "MP", 0], ["Paul N'Dri", fr ? "Maire" : "Mayor", 1]] as [string, string, number][]).map(([n, r, t]) => (
            <div key={n} className="flex items-center gap-2 py-1.5">
              <Face name={n} size={26} tone={t} />
              <span className="min-w-0"><b className="block truncate text-[11px]">{n}</b><span className="block text-[10px] text-[#5b6168]">{r}</span></span>
            </div>
          ))}
        </>
      ),
    },
    {
      title: fr ? "Échéances" : "Deadlines",
      body: (
        <>
          <Line a={fr ? "Carte d'identité" : "ID card"} b={fr ? "42 j" : "42 d"} tone="#F07C00" />
          <Line a={fr ? "Passeport" : "Passport"} b={fr ? "8 mois" : "8 mo"} />
          <Line a={fr ? "Permis de conduire" : "Driving licence"} b={fr ? "2 ans" : "2 yrs"} />
        </>
      ),
    },
  ];
}

// ------------------------------------------------------------------------------------------------
// 3. A call: from the conversation to the reactions
// ------------------------------------------------------------------------------------------------

const CHAT_VIDEO = { x: 181, y: 51 };

function ChatScreen({ fr }: { fr: boolean }) {
  return (
    <div className="absolute inset-0 bg-[#f6f5f2] text-[#16181c]">
      <StatusBar dark />
      <div className="absolute inset-x-0 top-0 h-[68px] border-b border-black/5 bg-white" />
      <div className="absolute left-[10px] top-[38px] flex items-center gap-2">
        <I.back className="h-4 w-4" />
        <Face name="Awa Traoré" size={26} photo />
        <span><b className="block text-[11.5px] leading-tight">Awa Traoré</b><span className="block text-[9.5px] leading-tight text-[#0A7A4A]">{fr ? "En ligne" : "Online"}</span></span>
      </div>
      <At x={CHAT_VIDEO.x - 28} y={CHAT_VIDEO.y} w={22} className="text-[#0A7A4A]"><CallIcons.phoneOutline className="h-[15px] w-[15px]" /></At>
      <At x={CHAT_VIDEO.x} y={CHAT_VIDEO.y} w={22} className="text-[#0A7A4A]"><CallIcons.video className="h-[16px] w-[16px]" /></At>
      <div className="absolute inset-x-[10px] top-[80px] space-y-1.5 text-[11px]">
        <p className="max-w-[78%] rounded-2xl rounded-bl-md bg-white px-2.5 py-1.5 shadow-sm">{fr ? "Bonsoir ! Tu as vu la réunion du conseil ?" : "Evening! Did you see the council meeting?"}</p>
        <p className="ml-auto max-w-[78%] rounded-2xl rounded-br-md bg-[#0A7A4A] px-2.5 py-1.5 text-white">{fr ? "Oui ! Je t'appelle, ce sera plus simple" : "Yes! Let me call you, it'll be easier"}</p>
      </div>
      <div className="absolute inset-x-2 bottom-3 flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-[11px] shadow-sm">
        <span className="min-w-0 flex-1 truncate text-[#8a9097]">Message</span>
        <I.send className="h-4 w-4 text-[#0A7A4A]" />
      </div>
    </div>
  );
}

function Ringing({ fr, name }: { fr: boolean; name: string }) {
  const pic = castPhoto(name);
  return (
    <div className="absolute inset-0 flex flex-col items-center overflow-hidden bg-[radial-gradient(90%_60%_at_50%_30%,#1f6b4b,#0b241a_70%)] pt-[96px] text-white">
      {/* Like the phone's own call screen: their photo, blurred, fills the background. */}
      {pic && <Snap src={pic[0]} className="scale-125 opacity-70 blur-[18px]" />}
      {pic && <span className="absolute inset-0 bg-black/35" />}
      <span className="gx-ringing relative rounded-full"><Face name={name} size={78} photo /></span>
      <p className="relative mt-4 font-display text-[16px] font-bold">{name}</p>
      <p className="relative mt-0.5 text-[11px] text-white/80">{fr ? "Ça sonne…" : "Ringing…"}</p>
      <At x={101} y={392} w={40} className="rounded-full bg-[#E5484D]"><CallIcons.hangup className="h-[20px] w-[20px]" /></At>
    </div>
  );
}

export function CallScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [screen, setScreen] = useState<"chat" | "ring" | "call">("chat");
  const [chrome, setChrome] = useState(true);
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState(-1);
  const [cam, setCam] = useState<Cam>(null);
  const floats = useFloats();
  const clock = useClock(screen === "call", paused);
  usePlay(
    () => {
      const react = (i: number) => () => {
        setPicked(i);
        floats.fire(QUICK[i][1], EMO_X[i], EMO_Y - 26);
        window.setTimeout(() => setPicked(-1), 260);
      };
      return timeline()
        .wait(900)
        .tap(setF, CHAT_VIDEO.x, CHAT_VIDEO.y, () => setScreen("ring"))
        .hide(setF)
        .wait(1500)
        .do(() => { setScreen("call"); setCam({ x: 101, y: 150, z: 1.1 }); })
        .wait(1200)
        .do(() => setCam(null))
        .tap(setF, 60, 170, () => setChrome(false))
        .wait(800)
        .tap(setF, 60, 170, () => setChrome(true), { glide: 80 })
        .wait(250)
        .tap(setF, CTL_X[0], CTL_Y, () => setMore(true))
        .do(() => setCam({ x: 101, y: 250, z: 1.22 }))
        .wait(650)
        .tap(setF, EMO_X[1], EMO_Y, react(1), { glide: 420 })
        .tap(setF, EMO_X[2], EMO_Y, react(2), { glide: 200 })
        .tap(setF, EMO_X[5], EMO_Y, react(5), { glide: 320 })
        .tap(setF, EMO_X[1], EMO_Y, react(1), { glide: 360 })
        .wait(500)
        .do(() => setCam(null))
        .tap(setF, 60, 150, () => setMore(false))
        .hide(setF)
        .end(1900);
    },
    () => { setScreen("chat"); setChrome(true); setMore(false); setPicked(-1); setCam(null); floats.clear(); setF(FINGER); },
    paused,
    onLength,
  );
  return (
    <Phone cam={cam}>
      {screen === "chat" && <ChatScreen fr={fr} />}
      {screen === "ring" && <div className="gx-scene-in absolute inset-0"><Ringing fr={fr} name="Awa Traoré" /></div>}
      {screen === "call" && (
        <div className="fade-in absolute inset-0">
          <Stage />
          <SelfTile buttons={chrome} />
          <CallTop title="Awa Traoré" status={`${clock} · ${fr ? "chiffré" : "encrypted"}`} show={chrome} />
          <CallControls show={chrome} more={more} />
          <MorePanel open={more} fr={fr} picked={picked} />
          <Floats items={floats.items} onGone={floats.gone} />
        </div>
      )}
      {screen !== "chat" && <StatusBar />}
      <FingerDot f={f} />
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 4. Effects, as in app/components/call/effects-panel.tsx
// ------------------------------------------------------------------------------------------------

const SW_Y = 300;
const SW_X = [25, 63, 101, 139, 177];
const TAB_Y = 384;
const TAB_X = [41, 101, 161];
const BULB = { x: 154, y: 46 };

type Fx = { tab: 0 | 1 | 2; filter: number; face: number; bg: number; low: boolean };
const FX0: Fx = { tab: 0, filter: 0, face: 0, bg: 0, low: false };
const FILTER_CSS = ["none", "saturate(1.5) contrast(1.08)", "sepia(.28) saturate(1.3) brightness(1.04)", "saturate(.9) hue-rotate(12deg) brightness(1.03)", "grayscale(1) contrast(1.1)"];
const FACE_ID = ["none", "none", "none", "shades", "crown"] as const;
const BG_ID: Bg[] = ["room", "blurLight", "blur", "studio", "flag"];

/**
 * My picture in the effects screen. With the photos made, it is built in layers as the real effect
 * works: my room (sharp or blurred) or a replaced background, me cut out on top, then the face
 * effect; the layers drift together like a hand-held phone. Without them, the drawing.
 */
function MePreview({ bg, face }: { bg: Bg; face: "none" | "crown" | "shades" }) {
  const cut = guidePhoto("appel-moi-detouree");
  const room = guidePhoto("bureau-vide");
  const me = guidePhoto("appel-moi");
  // My photo without its cut-out yet: the photo and the face effects, the background left as it is.
  if (me && (!cut || !room))
    return (
      <div className="gx-live absolute inset-0">
        <Snap src={me} pos="50% 30%" />
        {face === "crown" && <span key="crown" className="absolute left-1/2 top-[-2%] -ml-[22px] text-[44px] leading-none" style={{ animation: "gx-pop .5s cubic-bezier(.34,1.56,.64,1) both" }}>👑</span>}
        {face === "shades" && <span key="shades" className="absolute left-1/2 top-[18%] -ml-[25px] text-[50px] leading-none" style={{ animation: "gx-pop .5s cubic-bezier(.34,1.56,.64,1) both" }}>🕶️</span>}
        <Lens />
      </div>
    );
  if (!cut || !room)
    return (
      <>
        <Backdrop bg={bg} tone={1} />
        <Person look={1} shirt="#F07C00" face={face} className="absolute -bottom-[6px] left-1/2 h-[206px] w-[152px] -translate-x-1/2" />
      </>
    );
  const blur = bg === "blur" ? 7 : bg === "blurLight" ? 3 : 0;
  const pop = { transformBox: "fill-box", animation: "gx-pop .5s cubic-bezier(.34,1.56,.64,1) both" } as React.CSSProperties;
  return (
    <div className="gx-live absolute inset-0">
      {BG_FILL[bg] ? (
        <div className="absolute inset-0" style={{ background: BG_FILL[bg] }} />
      ) : (
        <Snap src={room} style={{ filter: blur ? `blur(${blur}px)` : "none", transform: blur ? "scale(1.12)" : "none", transition: "filter .5s ease, transform .5s ease" }} />
      )}
      <Snap src={cut} className="gx-head" />
      {face === "crown" && <span key="crown" className="absolute left-1/2 top-[6%] -ml-[22px] text-[44px] leading-none" style={pop}>👑</span>}
      {face === "shades" && <span key="shades" className="absolute left-1/2 top-[27%] -ml-[25px] text-[50px] leading-none" style={pop}>🕶️</span>}
      <Lens />
    </div>
  );
}

export function EffectsScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [open, setOpen] = useState(false);
  const [fx, setFx] = useState<Fx>(FX0);
  const [cam, setCam] = useState<Cam>(null);
  const set = (p: Partial<Fx>) => () => setFx((s) => ({ ...s, ...p }));
  usePlay(
    () =>
      timeline()
        .wait(800)
        .tap(setF, FX.x, FX.y, () => setOpen(true))
        .do(() => setCam({ x: 101, y: 165, z: 1.14 }))
        .wait(500)
        .tap(setF, BULB.x, BULB.y, set({ low: true }), { glide: 420 })
        .wait(500)
        .tap(setF, SW_X[1], SW_Y, set({ filter: 1 }))
        .wait(650)
        .tap(setF, SW_X[2], SW_Y, set({ filter: 2 }), { glide: 260 })
        .wait(650)
        .tap(setF, TAB_X[1], TAB_Y, set({ tab: 1 }), { glide: 380 })
        .wait(300)
        .tap(setF, SW_X[4], SW_Y, set({ face: 4 }), { glide: 420 })
        .wait(850)
        .tap(setF, SW_X[3], SW_Y, set({ face: 3 }), { glide: 260 })
        .wait(850)
        .tap(setF, TAB_X[2], TAB_Y, set({ tab: 2 }), { glide: 380 })
        .wait(300)
        .tap(setF, SW_X[2], SW_Y, set({ bg: 2 }), { glide: 420 })
        .wait(850)
        .tap(setF, SW_X[4], SW_Y, set({ bg: 4 }), { glide: 300 })
        .hide(setF)
        .wait(500)
        .do(() => setCam(null))
        .end(1700),
    () => { setOpen(false); setFx(FX0); setCam(null); setF(FINGER); },
    paused,
    onLength,
  );
  const names = [
    fr ? ["Aucun", "Vif", "Chaud", "Froid", "Noir et blanc"] : ["None", "Vivid", "Warm", "Cool", "B & W"],
    fr ? ["Aucun", "Chiot", "Cœurs", "Lunettes", "Couronne"] : ["None", "Puppy", "Hearts", "Shades", "Crown"],
    fr ? ["Aucun", "Flou léger", "Flou", "Studio", "Côte d'Ivoire"] : ["None", "Light blur", "Blur", "Studio", "Côte d'Ivoire"],
  ][fx.tab];
  const sel = [fx.filter, fx.face, fx.bg][fx.tab];
  const swatch = (i: number) => {
    if (i === 0) return <MoreIcons.none className="h-[14px] w-[14px]" />;
    if (fx.tab === 0) return <span className="block h-full w-full rounded-full" style={{ background: "linear-gradient(135deg,#ffb36b,#ff6f91 35%,#6a8dff 70%,#3dd68c)", filter: FILTER_CSS[i] }} />;
    if (fx.tab === 1) return <span className="text-[15px] leading-none">{["", "🐶", "😍", "🕶️", "👑"][i]}</span>;
    if (i <= 2) return <span className="block h-full w-full rounded-full bg-[radial-gradient(circle_at_50%_40%,#e9e4da,#8a8f98)]" style={{ filter: `blur(${i}px)` }} />;
    return <span className="block h-full w-full rounded-full" style={{ background: BG_FILL[BG_ID[i]] }} />;
  };
  const look = `${FILTER_CSS[fx.filter] === "none" ? "" : FILTER_CSS[fx.filter]} ${fx.low ? "brightness(1.28)" : "brightness(.82)"}`.trim();
  return (
    <Phone cam={cam}>
      <Stage />
      <SelfTile hot={open} />
      <CallTop title="Awa Traoré" status={`2:14 · ${fr ? "chiffré" : "encrypted"}`} />
      <CallControls />
      <StatusBar />
      {/* The effects screen: my own picture, big, and what to put on it. */}
      <div className="absolute inset-0 z-30 text-white transition-all duration-400" style={{ background: "rgba(14,16,18,.9)", backdropFilter: "blur(18px)", opacity: open ? 1 : 0, transform: open ? "none" : "scale(1.04)", pointerEvents: "none" }}>
        <At x={22} y={46} w={22} className="rounded-full bg-white/15"><MoreIcons.back className="h-[12px] w-[12px]" /></At>
        <At {...BULB} w={22} className={`rounded-full transition-colors ${fx.low ? "bg-white text-[#16181C]" : "bg-white/15"}`}><MoreIcons.bulb className="h-[12px] w-[12px]" /></At>
        <At x={180} y={46} w={22} className="rounded-full bg-white/15"><MoreIcons.wand className="h-[12px] w-[12px]" /></At>
        <div className="absolute overflow-hidden rounded-[14px] bg-black shadow-2xl" style={{ left: 28, top: 66, width: 146, height: 195, filter: look, transition: "filter .45s ease" }}>
          <MePreview bg={BG_ID[fx.bg]} face={FACE_ID[fx.face]} />
        </div>
        {names.map((n, i) => (
          <Fragment key={`${fx.tab}-${i}`}>
            <At x={SW_X[i]} y={SW_Y} w={30} className={`gx-pop overflow-hidden rounded-full bg-white/10 p-[2px] transition-shadow ${sel === i ? "ring-2 ring-white" : "ring-1 ring-white/15"}`} style={{ ["--at" as string]: `${i * 0.04}s` } as React.CSSProperties}>{swatch(i)}</At>
            <At x={SW_X[i]} y={SW_Y + 24} w={40} h={10} className={`text-[7px] leading-none ${sel === i ? "font-bold text-white" : "text-white/70"}`}><span className="truncate">{n}</span></At>
          </Fragment>
        ))}
        <span className="absolute inset-x-0 bottom-0 border-t border-white/10 bg-black/40" style={{ top: 360 }} />
        {(fr ? ["FILTRES", "EFFETS", "ARRIÈRE-PLAN"] : ["FILTERS", "EFFECTS", "BACKGROUND"]).map((tname, i) => (
          <At key={tname} x={TAB_X[i]} y={TAB_Y} w={64} h={22} className={`text-[7.5px] font-bold tracking-wide transition-colors ${fx.tab === i ? "text-[#F5B042]" : "text-white/80"}`}>
            {tname}
            {fx.tab === i && <span className="absolute bottom-0 left-1/2 h-[3px] w-[3px] -translate-x-1/2 rounded-full bg-[#F5B042]" />}
          </At>
        ))}
      </div>
      <FingerDot f={f} />
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 5. Group calls
// ------------------------------------------------------------------------------------------------

/** Everyone in the group call, in the order they join. The second one is me. */
const CAST: [string, string][] = [["Awa", "#0A7A4A"], ["", "#F07C00"], ["Yao", "#1e40af"], ["Aya", "#b45309"], ["Moussa", "#6b21a8"], ["Koffi", "#0e7490"], ["Mariam", "#be123c"], ["Serge", "#3f6212"]];
const LIST_Y = [122, 156, 190];
const LIST_BTN_X = 162;
const LIST_CLOSE = { x: 176, y: 80 };

export function GroupScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [sheet, setSheet] = useState(false);
  const [asked, setAsked] = useState(0);
  // How many people are in the call, me included.
  const [n, setN] = useState(2);
  const [cam, setCam] = useState<Cam>(null);
  const clock = useClock(true, paused, 95);
  usePlay(
    () => {
      const tl = timeline().wait(900).tap(setF, ADD.x, ADD.y, () => setSheet(true)).do(() => setCam({ x: 101, y: 140, z: 1.16 })).wait(450);
      LIST_Y.forEach((y, i) => tl.tap(setF, LIST_BTN_X, y, () => setAsked(i + 1), { glide: i ? 240 : 420 }).wait(200));
      tl.tap(setF, LIST_CLOSE.x, LIST_CLOSE.y, () => { setSheet(false); setCam(null); }, { glide: 380 }).hide(setF).wait(350);
      for (let k = 3; k <= 5; k++) tl.do(() => setN(k)).wait(700);
      tl.wait(600);
      for (let k = 6; k <= 8; k++) tl.do(() => setN(k)).wait(420);
      return tl.end(2600);
    },
    () => { setSheet(false); setAsked(0); setN(2); setCam(null); setF(FINGER); },
    paused,
    onLength,
  );
  const rows = Math.ceil(n / 2);
  return (
    <Phone cam={cam}>
      {n === 2 ? (
        <>
          <Stage />
          <SelfTile />
        </>
      ) : (
        <div className="absolute inset-0 bg-[#0E1012]">
          <div className="absolute grid gap-[4px]" style={{ left: 6, top: 62, width: 190, height: 308, gridTemplateColumns: "1fr 1fr", gridTemplateRows: `repeat(${rows}, 1fr)` }}>
            {CAST.slice(0, n).map(([name, shirt], i) => (
              <div key={i} className="gx-pop relative overflow-hidden rounded-[12px] bg-black" style={{ gridColumn: n % 2 === 1 && i === n - 1 ? "span 2" : undefined }}>
                {castPhoto(name) ? (
                  <Feed who={name} pos="50% 30%" seed={i} />
                ) : (
                  <>
                    <Backdrop tone={i} />
                    <Person look={i} shirt={shirt} className="absolute -bottom-[4%] left-1/2 h-[92%] -translate-x-1/2" style={{ aspectRatio: "140 / 190" }} />
                  </>
                )}
                <span className="absolute bottom-1 left-1.5 rounded-full bg-black/45 px-1.5 py-[1px] text-[8px] font-bold text-white">{name || (fr ? "Vous" : "You")}</span>
                <span className="absolute inset-0 rounded-[12px]" style={{ boxShadow: "inset 0 0 0 2.5px #3ddc97", opacity: 0, animation: `gx-speak ${n * 1.1}s ease-in-out ${i * 1.1}s infinite` }} />
              </div>
            ))}
          </div>
        </div>
      )}
      <CallTop title={n === 2 ? "Awa Traoré" : fr ? "Appel de groupe" : "Group call"} status={n === 2 ? `${clock} · ${fr ? "chiffré" : "encrypted"}` : `${clock} · ${n} ${fr ? "personnes" : "people"}`} />
      <CallControls />
      <StatusBar />
      {/* "Ajouter quelqu'un": the people who follow me. */}
      <div className="absolute z-30 overflow-hidden rounded-[16px] text-white transition-all duration-300" style={{ left: 9, top: 62, width: 184, height: 308, ...glass, background: "rgba(20,22,26,.86)", opacity: sheet ? 1 : 0, transform: sheet ? "none" : "translateY(18px) scale(.97)", transitionTimingFunction: EASE, pointerEvents: "none" }}>
        <span className="absolute flex items-center rounded-full bg-white/15 px-2.5 text-[9.5px] text-white/60" style={{ left: 8, top: 7, width: 142, height: 22 }}>{fr ? "Ajouter quelqu'un" : "Add someone"}</span>
        <At x={LIST_CLOSE.x - 9} y={LIST_CLOSE.y - 62} w={22} className="rounded-full bg-white/15"><MoreIcons.back className="h-[11px] w-[11px] -rotate-90" /></At>
        {CAST.slice(2, 5).map(([name], i) => (
          <span key={name}>
            <span className="absolute flex items-center gap-2" style={{ left: 9, top: LIST_Y[i] - 62 - 13 }}>
              <Face name={`${name} ${["Kouassi", "Koné", "Diabaté"][i]}`} size={26} tone={i + 2} photo />
              <span><b className="block text-[10.5px] leading-tight">{name} {["Kouassi", "Koné", "Diabaté"][i]}</b><span className="block text-[8.5px] leading-tight text-white/60">{asked > i ? (fr ? "Ça sonne…" : "Ringing…") : `@${name.toLowerCase()}`}</span></span>
            </span>
            <At x={LIST_BTN_X - 9} y={LIST_Y[i] - 62} w={40} h={20} className={`rounded-full text-[8.5px] font-bold transition-colors duration-200 ${asked > i ? "bg-white/15 text-white/80" : "bg-[#0A7A4A] text-white"}`}>{asked > i ? "✓" : fr ? "Appeler" : "Call"}</At>
          </span>
        ))}
        <p className="absolute inset-x-3 bottom-3 text-center text-[8.5px] leading-snug text-white/60">{fr ? "8 personnes au maximum par appel" : "Up to 8 people per call"}</p>
      </div>
      <FingerDot f={f} />
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 6. Floating window
// ------------------------------------------------------------------------------------------------

export function PipScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [more, setMore] = useState(false);
  const [hot, setHot] = useState(-1);
  const [box, setBox] = useState<"full" | "tr" | "bl">("full");
  usePlay(
    () =>
      timeline()
        .wait(800)
        .tap(setF, CTL_X[0], CTL_Y, () => setMore(true))
        .wait(450)
        .tap(setF, 70, ROW_Y[1], () => setHot(1), { glide: 420 })
        .do(() => { setMore(false); setBox("tr"); })
        .wait(1300)
        .tap(setF, 152, 92, undefined, { hold: 120 })
        .drag(setF, 50, 300, () => setBox("bl"))
        .wait(500)
        .hide(setF)
        .end(2300),
    () => { setMore(false); setHot(-1); setBox("full"); setF(FINGER); },
    paused,
    onLength,
  );
  const full = box === "full";
  const pos = full ? { left: 0, top: 0, width: 202, height: 432, r: 0 } : box === "tr" ? { left: 114, top: 38, width: 76, height: 108, r: 14 } : { left: 12, top: 246, width: 76, height: 108, r: 14 };
  return (
    <Phone>
      <HomeScreen>
        <div className="absolute inset-x-[12px] top-[40px] rounded-[18px] bg-white/15 p-3 text-white">
          <p className="text-[9.5px] font-bold uppercase tracking-wide text-white/80">{fr ? "Plans" : "Maps"}</p>
          <div className="relative mt-2 h-[64px] overflow-hidden rounded-xl bg-[linear-gradient(135deg,#bfe3ff,#e9f5d9)]">
            <span className="absolute left-[10%] top-[60%] h-[3px] w-[80%] -rotate-12 rounded bg-white" />
            <span className="absolute left-[40%] top-[10%] h-[80%] w-[3px] rotate-12 rounded bg-white" />
            <span className="absolute left-[56%] top-[34%] h-2.5 w-2.5 rounded-full bg-[#E5484D] ring-2 ring-white" />
          </div>
        </div>
      </HomeScreen>
      <StatusBar />
      <div className="absolute z-10 overflow-hidden" style={{ left: pos.left, top: pos.top, width: pos.width, height: pos.height, borderRadius: pos.r, boxShadow: full ? "none" : "0 14px 34px rgba(0,0,0,.55), inset 0 0 0 1.5px rgba(255,255,255,.35)", transition: "all .75s cubic-bezier(.45,0,.2,1)" }}>
        <div className="absolute left-1/2 top-1/2 h-[432px] w-[202px] origin-center" style={{ transform: `translate(-50%,-50%) scale(${full ? 1 : 0.42})`, transition: "transform .75s cubic-bezier(.45,0,.2,1)" }}>
          <Stage />
          {full && <SelfTile />}
          {full && <CallTop title="Awa Traoré" status={`5:07 · ${fr ? "chiffré" : "encrypted"}`} />}
          {full && <CallControls more={more} />}
          {full && <MorePanel open={more} fr={fr} hot={hot} />}
        </div>
      </div>
      <FingerDot f={f} />
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 7. Share from Photos
// ------------------------------------------------------------------------------------------------

const SHARE_BTN = { x: 24, y: 408 };
const SHARE_US = { x: 124, y: 340 };
const POST_BTN = { x: 172, y: 78 };

export function ShareScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [compose, setCompose] = useState(false);
  const [text, setText] = useState("");
  const [done, setDone] = useState(false);
  const [cam, setCam] = useState<Cam>(null);
  const line = fr ? "Coucher de soleil sur la lagune Ébrié ce soir 🌅" : "Sunset over the Ébrié lagoon tonight 🌅";
  usePlay(
    () =>
      timeline()
        .wait(800)
        .tap(setF, 34, 86, () => setOpen(true))
        .wait(500)
        .tap(setF, SHARE_BTN.x, SHARE_BTN.y, () => setSheet(true))
        .do(() => setCam({ x: SHARE_US.x, y: SHARE_US.y - 20, z: 1.2 }))
        .wait(800)
        .tap(setF, SHARE_US.x, SHARE_US.y, () => { setSheet(false); setCompose(true); setCam(null); })
        .hide(setF)
        .wait(450)
        .type(setText, line, 50)
        .wait(350)
        .tap(setF, POST_BTN.x, POST_BTN.y, () => { setCompose(false); setOpen(false); setDone(true); })
        .hide(setF)
        .end(2300),
    () => { setOpen(false); setSheet(false); setCompose(false); setText(""); setDone(false); setCam(null); setF(FINGER); },
    paused,
    onLength,
  );
  return (
    <Phone cam={cam}>
      <div className="absolute inset-0 bg-white">
        <StatusBar dark />
        <p className="absolute left-3 top-[32px] text-[16px] font-extrabold text-[#16181c]">Photos</p>
        <div className="absolute inset-x-0 top-[56px] grid grid-cols-3 gap-[2px]">{SHOTS.map((_, i) => <Shot key={i} i={i} className="aspect-square" />)}</div>
      </div>
      <div className="absolute inset-0 bg-black transition-opacity duration-300" style={{ opacity: open ? 1 : 0 }}>
        <Shot i={0} className="absolute inset-x-0 top-[96px] h-[230px] transition-transform duration-500" style={{ transform: open ? "none" : "scale(.3) translate(-110%,-90%)", transitionTimingFunction: EASE }} />
        <At {...SHARE_BTN} w={24} className="text-[#3b82f6]"><I.share className="h-[18px] w-[18px]" /></At>
        <At x={101} y={408} w={24} className="text-[#3b82f6]"><I.heart className="h-[18px] w-[18px]" /></At>
        <At x={178} y={408} w={24} className="text-[#3b82f6]"><I.trash className="h-[18px] w-[18px]" /></At>
      </div>
      {/* The system's share sheet. */}
      <div className="absolute inset-x-0 bottom-0 z-20 rounded-t-[20px] bg-[#f4f2ee] text-[#16181c] transition-transform duration-500" style={{ top: 262, transform: sheet ? "none" : "translateY(105%)", transitionTimingFunction: EASE }}>
        <div className="absolute left-3 top-3 flex items-center gap-2"><Shot i={0} className="h-8 w-8 rounded-lg" /><span className="text-[10.5px] font-bold">{fr ? "1 photo sélectionnée" : "1 photo selected"}</span></div>
        {["Messages", "Mail", "POLITIQUE", "Notes"].map((a, i) => (
          <span key={a}>
            <At x={32 + i * 46} y={SHARE_US.y - 262} w={36}>{i === 2 ? <AppIcon size={36} /> : <i className="block h-[36px] w-[36px] rounded-[10px]" style={{ background: ["#34c759", "#3b82f6", "", "#facc15"][i] }} />}</At>
            <At x={32 + i * 46} y={SHARE_US.y - 262 + 27} w={46} h={10} className={`text-[7.5px] ${i === 2 ? "font-bold" : "font-medium"}`}>{a}</At>
          </span>
        ))}
        <div className="absolute inset-x-3 top-[116px] space-y-1.5 rounded-xl bg-white p-2.5 text-[10px] font-semibold"><p>{fr ? "Copier la photo" : "Copy photo"}</p><p>{fr ? "Enregistrer dans Fichiers" : "Save to Files"}</p></div>
      </div>
      <ComposeSheet fr={fr} open={compose} text={text} photo top={56} />
      <Toast show={done}><I.check className="h-3.5 w-3.5 text-[#3ddc97]" />{fr ? "Publié sur POLITIQUE" : "Posted on POLITIQUE"}</Toast>
      <FingerDot f={f} />
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 8. Notifications on the lock screen
// ------------------------------------------------------------------------------------------------

export function NotifScene({ fr }: SceneProps) {
  const notes = [
    { who: "Awa Traoré", t: 0, title: "Awa Traoré", body: fr ? "Ta photo du marché est superbe 👏" : "Your market photo is great 👏", photo: 3 },
    { who: "Yao Kouassi", t: 1, title: fr ? "Appel vidéo manqué" : "Missed video call", body: fr ? "Yao Kouassi · touchez pour rappeler" : "Yao Kouassi · tap to call back" },
    { who: "Aya Koné", t: 2, title: fr ? "Aya Koné vous a répondu" : "Aya Koné replied", body: fr ? "« D'accord avec toi pour le pont »" : "“Agree with you on the bridge”", photo: 1 },
  ];
  return (
    <Phone>
      <div className="absolute inset-0" style={{ background: "linear-gradient(170deg,#7a3b12,#2a1206 55%,#0b241a)" }} />
      {guidePhoto("fond-ecran") && <Snap src={guidePhoto("fond-ecran")!} className="gx-dolly" />}
      <StatusBar />
      <p className="relative pt-12 text-center text-[11px] font-semibold text-white/85">{fr ? "samedi 6 décembre" : "Saturday, December 6"}</p>
      <p className="relative text-center font-display text-[54px] font-bold leading-none text-white/95">9:41</p>
      <div className="relative mt-6 space-y-2 px-2.5">
        {notes.map((n, i) => (
          <div key={i} className="gx-note" style={{ ["--at" as string]: `${0.5 + i * 1.2}s` } as React.CSSProperties}>
            <span className="relative flex-none">
              <Face name={n.who} size={32} tone={n.t} photo />
              <AppIcon size={13} className="absolute -bottom-0.5 -right-0.5 ring-2 ring-white" />
            </span>
            <span className="min-w-0 flex-1">
              <b className="block truncate text-[10.5px]">{n.title}</b>
              <span className="block truncate text-[10px] text-[#3b4046]">{n.body}</span>
            </span>
            {n.photo !== undefined && <Shot i={n.photo} className="h-8 w-8 flex-none rounded-md" />}
          </div>
        ))}
      </div>
      <div className="absolute inset-x-0 bottom-8 flex justify-center">
        <span className="gx-in flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-[9.5px] font-bold text-white backdrop-blur" style={{ ["--at" as string]: "4.2s" } as React.CSSProperties}>
          <I.check className="h-3 w-3 text-[#3ddc97]" />{fr ? "Pages déjà vues : lisibles hors ligne" : "Pages you've seen: readable offline"}
        </span>
      </div>
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 9. Sign in with Apple or Google
// ------------------------------------------------------------------------------------------------

const SIGN_APPLE = { x: 101, y: 262 };
const SIGN_OK = { x: 101, y: 388 };

export function SigninScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [step, setStep] = useState<"form" | "sheet" | "ok">("form");
  usePlay(
    () =>
      timeline()
        .wait(1000)
        .tap(setF, SIGN_APPLE.x, SIGN_APPLE.y, () => setStep("sheet"))
        .wait(700)
        .tap(setF, SIGN_OK.x, SIGN_OK.y, () => setStep("ok"))
        .hide(setF)
        .end(2800),
    () => { setStep("form"); setF(FINGER); },
    paused,
    onLength,
  );
  return (
    <Phone>
      <div className="absolute inset-0 bg-white text-[#16181c]">
        <StatusBar dark />
        <At x={101} y={110} w={58}><AppIcon size={58} /></At>
        <p className="absolute inset-x-0 top-[150px] text-center font-display text-[19px] font-extrabold">POLITIQUE</p>
        <p className="absolute inset-x-4 top-[178px] text-center text-[10.5px] leading-snug text-[#5b6168]">{fr ? "Connectez-vous pour suivre vos élus" : "Sign in to follow your officials"}</p>
        <At {...SIGN_APPLE} w={170} h={36}><span className="gx-signin bg-black text-white [&>svg]:h-3.5 [&>svg]:w-3.5" style={{ width: "100%", height: "100%", fontSize: 11.5, ["--at" as string]: "0s" } as React.CSSProperties}><AppleMark />{fr ? "Continuer avec Apple" : "Continue with Apple"}</span></At>
        <At x={101} y={306} w={170} h={36}><span className="gx-signin border border-[#dadce0] bg-white [&>svg]:h-3.5 [&>svg]:w-3.5" style={{ width: "100%", height: "100%", fontSize: 11.5, ["--at" as string]: ".7s" } as React.CSSProperties}><GoogleMark />{fr ? "Continuer avec Google" : "Continue with Google"}</span></At>
        <At x={101} y={350} w={170} h={36} className="rounded-full bg-[#f1efe9] text-[11px] font-bold">{fr ? "Recevoir un code par e-mail" : "Get a code by e-mail"}</At>
      </div>
      <div className="absolute inset-0 z-10 bg-black/45 transition-opacity duration-300" style={{ opacity: step === "sheet" ? 1 : 0 }} />
      <div className="absolute inset-x-0 bottom-0 z-20 rounded-t-[20px] bg-white text-[#16181c] transition-transform duration-500" style={{ top: 250, transform: step === "sheet" ? "none" : "translateY(105%)", transitionTimingFunction: EASE }}>
        <p className="absolute inset-x-0 top-[18px] flex items-center justify-center gap-1.5 text-[12px] font-bold"><span className="[&>svg]:h-3.5 [&>svg]:w-3.5"><AppleMark /></span>{fr ? "Se connecter avec Apple" : "Sign in with Apple"}</p>
        <div className="absolute inset-x-4 top-[50px] flex items-center gap-2 rounded-xl bg-[#f4f2ee] p-2.5"><AppIcon size={26} /><span className="text-[10px] leading-snug">{fr ? "Utiliser votre compte Apple pour " : "Use your Apple Account for "}<b>POLITIQUE</b></span></div>
        <At x={SIGN_OK.x} y={SIGN_OK.y - 250} w={170} h={34} className="rounded-full bg-black text-[11.5px] font-bold text-white">{fr ? "Continuer" : "Continue"}</At>
      </div>
      <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-white text-[#16181c] transition-opacity duration-500" style={{ opacity: step === "ok" ? 1 : 0 }}>
        {step === "ok" && (
          <>
            <span className="gx-pop flex h-16 w-16 items-center justify-center rounded-full bg-[#0A7A4A] text-white"><I.check className="h-8 w-8" /></span>
            <p className="gx-in mt-4 text-[16px] font-extrabold" style={{ ["--at" as string]: ".2s" } as React.CSSProperties}>{fr ? "Bon retour, Awa !" : "Welcome back, Awa!"}</p>
            <p className="gx-in mt-1 px-6 text-center text-[10.5px] leading-snug text-[#5b6168]" style={{ ["--at" as string]: ".35s" } as React.CSSProperties}>{fr ? "Connectée en un geste, sans attendre de code." : "Signed in with one tap, no code to wait for."}</p>
          </>
        )}
      </div>
      <FingerDot f={f} />
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 10. Quick actions on the icon
// ------------------------------------------------------------------------------------------------

/** Second icon of the home screen's first row (see HomeScreen), and the menu that opens above it. */
const ICON_AT = { x: 77.5, y: 259.5 };
const MENU_ROW_Y = [141, 167, 193, 219];

export function ShortcutScene({ fr, paused, onLength }: SceneProps) {
  const [f, setF] = useFinger();
  const [menu, setMenu] = useState(false);
  const [compose, setCompose] = useState(false);
  const [text, setText] = useState("");
  const line = fr ? "Bonjour Abidjan ☀️ Qui vient à la réunion de quartier samedi ?" : "Good morning Abidjan ☀️ Who's coming to Saturday's neighbourhood meeting?";
  usePlay(
    () =>
      timeline()
        .wait(800)
        .press(setF, ICON_AT.x, ICON_AT.y, () => setMenu(true))
        .wait(700)
        .tap(setF, 70, MENU_ROW_Y[0], () => { setMenu(false); setCompose(true); }, { glide: 360 })
        .hide(setF)
        .wait(450)
        .type(setText, line, 46)
        .end(2000),
    () => { setMenu(false); setCompose(false); setText(""); setF(FINGER); },
    paused,
    onLength,
  );
  const rows: [string, React.ReactNode][] = [
    [fr ? "Publier" : "New post", <I.plus key="i" className="h-3.5 w-3.5" />],
    ["Messages", <I.mail key="i" className="h-3.5 w-3.5" />],
    [fr ? "Rechercher" : "Search", <I.search key="i" className="h-3.5 w-3.5" />],
    [fr ? "Ma commune" : "My town", <I.landmark key="i" className="h-3.5 w-3.5" />],
  ];
  return (
    <Phone>
      <div className="absolute inset-0 transition-[filter] duration-300" style={{ filter: menu ? "blur(5px) brightness(.65)" : "none" }}>
        <HomeScreen us={1} />
        <div className="absolute inset-x-[14px] top-[44px] grid grid-cols-4 gap-x-[14px] gap-y-[14px]">
          {Array.from({ length: 8 }).map((_, i) => <i key={i} className="block h-[33px] w-[33px] rounded-[9px]" style={{ background: ["rgba(255,255,255,.22)", "rgba(111,182,255,.5)", "rgba(240,124,0,.5)", "rgba(255,255,255,.3)"][i % 4] }} />)}
        </div>
      </div>
      <StatusBar />
      <At {...ICON_AT} w={33} className="z-10 transition-transform duration-300" style={{ transform: menu ? "scale(1.16)" : "none" }}><AppIcon size={33} style={{ boxShadow: menu ? "0 8px 22px rgba(0,0,0,.4)" : "none" }} /></At>
      <div className="absolute z-10 origin-bottom-left overflow-hidden rounded-[14px] bg-[#f4f2ee]/95 text-[#16181c] shadow-2xl transition-all duration-300" style={{ left: 22, top: MENU_ROW_Y[0] - 13, width: 150, height: 104, opacity: menu ? 1 : 0, transform: menu ? "none" : "scale(.6)", transitionTimingFunction: "cubic-bezier(.34,1.56,.64,1)" }}>
        {rows.map(([l, icon], i) => (
          <div key={l} className={`flex h-[26px] items-center justify-between px-3 text-[10.5px] font-semibold ${i ? "border-t border-black/5" : ""}`}>{l}{icon}</div>
        ))}
      </div>
      <ComposeSheet fr={fr} open={compose} text={text} />
      <FingerDot f={f} />
    </Phone>
  );
}

// ------------------------------------------------------------------------------------------------
// 11. The end
// ------------------------------------------------------------------------------------------------

export function EndScene() {
  return (
    <div className="relative flex h-[300px] w-[300px] items-center justify-center">
      <Confetti />
      <div className="gx-pop" style={{ ["--at" as string]: ".1s" } as React.CSSProperties}><Emoji code="1f973" size={150} /></div>
    </div>
  );
}
