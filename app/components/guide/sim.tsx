"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { StickerView } from "@/app/(app)/messages/[id]/sticker";
import { castPhoto } from "@/lib/guide-photos";

/**
 * The little engine behind the guides' demos: a phone, a finger that glides and taps, text that
 * types itself, all played from a timeline that pauses when the member holds the screen and starts
 * over when it ends. Every scene is made of plain elements, so it weighs nothing to download and
 * looks sharp at any size; nobody real appears in it (Awa, Yao, Aya and Moussa are made up).
 */

export type Cue = [at: number, run: () => void];
export type Script = { cues: Cue[]; total: number };

/** Builds a timeline: wait, do, tap, type. Times add up as the script is written. */
export function timeline() {
  let t = 0;
  const cues: Cue[] = [];
  const api = {
    wait(ms: number) {
      t += ms;
      return api;
    },
    do(run: () => void) {
      cues.push([t, run]);
      return api;
    },
    /** The finger glides to (x, y), presses, and `then` happens under it. `glide`: how long the trip takes. */
    tap(finger: FingerSet, x: number, y: number, then?: () => void, opts: { hold?: number; glide?: number } = {}) {
      const glide = opts.glide ?? 560;
      cues.push([t, () => finger((f) => ({ ...f, x, y, show: true, down: false, ms: glide }))]);
      t += glide + 60;
      cues.push([t, () => finger((f) => ({ ...f, down: true, n: f.n + 1 }))]);
      if (then) cues.push([t + 90, then]);
      t += opts.hold ?? 160;
      cues.push([t, () => finger((f) => ({ ...f, down: false }))]);
      t += 240;
      return api;
    },
    /** A long press: the finger stays down for a while before `then`. */
    press(finger: FingerSet, x: number, y: number, then?: () => void) {
      return api.tap(finger, x, y, undefined, { hold: 700 }).do(() => then?.());
    },
    /** The finger drags from where it is to (x, y), carrying `move` along. */
    drag(finger: FingerSet, x: number, y: number, move?: () => void) {
      cues.push([t, () => finger((f) => ({ ...f, down: true, n: f.n + 1, ms: 850 }))]);
      cues.push([t + 60, () => { finger((f) => ({ ...f, x, y })); move?.(); }]);
      t += 950;
      cues.push([t, () => finger((f) => ({ ...f, down: false }))]);
      t += 200;
      return api;
    },
    hide(finger: FingerSet) {
      cues.push([t, () => finger((f) => ({ ...f, show: false }))]);
      return api;
    },
    /** Types `text` one character at a time, with the small irregular rhythm of a thumb. */
    type(set: (s: string) => void, text: string, speed = 55) {
      const chars = Array.from(text);
      for (let i = 1; i <= chars.length; i++) {
        t += speed + ((i * 37) % 5) * 9;
        const s = chars.slice(0, i).join("");
        cues.push([t, () => set(s)]);
      }
      return api;
    },
    end(ms = 1200): Script {
      t += ms;
      return { cues, total: t };
    },
  };
  return api;
}

/**
 * Plays a script on a clock that only runs while the scene is shown and not held. When the end
 * is reached `reset` puts the scene back and it plays again.
 */
export function usePlay(make: () => Script, reset: () => void, paused: boolean, onLength?: (ms: number) => void) {
  const script = useMemo(make, []); // eslint-disable-line react-hooks/exhaustive-deps
  const state = useRef({ elapsed: 0, next: 0, last: 0 });
  // The stories time their progress bar on the film's own length.
  useEffect(() => {
    onLength?.(script.total);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (paused) return;
    let raf = 0;
    const s = state.current;
    s.last = performance.now();
    const tick = (now: number) => {
      s.elapsed += Math.min(now - s.last, 100);
      s.last = now;
      while (s.next < script.cues.length && script.cues[s.next][0] <= s.elapsed) {
        script.cues[s.next][1]();
        s.next++;
      }
      if (s.elapsed >= script.total) {
        s.elapsed = 0;
        s.next = 0;
        reset();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, script]); // eslint-disable-line react-hooks/exhaustive-deps
}

export type Finger = { x: number; y: number; show: boolean; down: boolean; n: number; ms?: number };
export type FingerSet = React.Dispatch<React.SetStateAction<Finger>>;
/** At rest the finger waits just under the screen, so its first move comes up from the thumb's side. */
export const FINGER: Finger = { x: 150, y: 470, show: false, down: false, n: 0 };

export function useFinger() {
  return useState<Finger>(FINGER);
}

/**
 * The fingertip: a soft disc that glides on a slight curve (as a thumb swings), hovers with a
 * wide soft shadow, sinks onto the glass when it presses, and leaves a ripple. `big` is the one
 * the tour moves over the real app, the size of a real fingertip.
 */
export function FingerDot({ f, big = false }: { f: Finger; big?: boolean }) {
  const d = big ? 44 : 30;
  const ring = big ? 76 : 48;
  const ms = f.ms ?? 560;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute z-30"
      style={{
        left: f.x,
        top: f.y,
        opacity: f.show ? 1 : 0,
        // Different curves on the two axes bend the path into an arc instead of a ruler line.
        transition: `left ${ms}ms cubic-bezier(.45,0,.2,1), top ${ms}ms cubic-bezier(.3,.15,.15,1), opacity .3s`,
      }}
    >
      {f.down && <span key={f.n} className="absolute rounded-full border-2 border-white/80" style={{ left: -ring / 2, top: -ring / 2, width: ring, height: ring, animation: "gx-tapring .5s ease-out forwards" }} />}
      {f.down && <span key={`w${f.n}`} className="absolute rounded-full" style={{ left: -ring / 2, top: -ring / 2, width: ring, height: ring, background: "radial-gradient(circle, rgba(255,255,255,.35), transparent 70%)", animation: "gx-tapring .7s ease-out forwards" }} />}
      <span
        className="absolute rounded-full"
        style={{
          left: -d / 2,
          top: -d / 2,
          width: d,
          height: d,
          background: "radial-gradient(circle at 40% 35%, rgba(255,255,255,.97), rgba(255,255,255,.6) 58%, rgba(255,255,255,.28))",
          boxShadow: f.down ? "0 1px 3px rgba(0,0,0,.4), 0 0 0 1.5px rgba(10,122,74,.7)" : "0 10px 22px rgba(0,0,0,.32), 0 3px 6px rgba(0,0,0,.18), 0 0 0 1.5px rgba(10,122,74,.5)",
          transform: f.down ? "scale(.76)" : "scale(1) translateY(-2px)",
          transition: "transform .14s ease, box-shadow .14s ease",
        }}
      />
    </span>
  );
}

/** Where the film's camera looks: a point of the screen and how close (1 = the whole screen). */
export type Cam = { x: number; y: number; z: number } | null;

/**
 * A drawn phone. Its screen is 202 × 432 points, the coordinates every scene uses. `cam` pushes
 * in on part of the screen, like a product film's close-up, and eases back out when it is null.
 * The whole phone leans with the member's swipe through the stories (--gx-ry, --gx-rx).
 */
export function Phone({ children, className = "", tilt = true, cam = null }: { children: React.ReactNode; className?: string; tilt?: boolean; cam?: Cam }) {
  // Zooming out keeps the point it zoomed in on, or the screen would jump to the centre first.
  const at = useRef({ x: 101, y: 216 });
  if (cam) at.current = { x: cam.x, y: cam.y };
  return (
    <div className="gx-tilt">
      <div className={`gx-phone ${tilt ? "" : "!animate-none"} ${className}`} style={{ width: 220, height: 450 }}>
        <div className="gx-screen">
          <div className="gx-cam" style={{ transform: cam ? `scale(${cam.z})` : "none", transformOrigin: `${at.current.x}px ${at.current.y}px` }}>
            {children}
          </div>
          <span aria-hidden="true" className="gx-glare" />
        </div>
      </div>
    </div>
  );
}

/** The status bar at the top of a drawn screen. */
export function StatusBar({ dark = false }: { dark?: boolean }) {
  return (
    <div className={`absolute inset-x-0 top-0 z-20 flex h-8 items-center justify-between px-5 pt-1 text-[10px] font-bold ${dark ? "text-ink" : "text-white"}`}>
      <span>9:41</span>
      <span className="flex items-center gap-1">
        <span className="flex items-end gap-[1.5px]">{[4, 6, 8, 10].map((h) => <i key={h} className="block w-[2.5px] rounded-sm bg-current" style={{ height: h }} />)}</span>
        <span className="ml-0.5 inline-block h-[9px] w-[17px] rounded-[3px] border border-current p-[1px]"><i className="block h-full w-3/4 rounded-[1px] bg-current" /></span>
      </span>
    </div>
  );
}

const TONES = ["#0A7A4A", "#F07C00", "#2563eb", "#9333ea", "#db2777", "#0891b2", "#65a30d", "#b45309"];

/**
 * A made-up person's round picture, head and shoulders (Ulrich: not a close-up on the face): their photo when it has been made (`photo`, citizens only:
 * an official always keeps initials), otherwise initials on a colour.
 */
export function Face({ name, size = 32, tone = 0, ring = false, photo = false }: { name: string; size?: number; tone?: number; ring?: boolean; photo?: boolean }) {
  const pic = photo ? castPhoto(name) : null;
  if (pic)
    return (
      <span
        role="img"
        aria-label={name}
        className={`block flex-none rounded-full bg-[#1c2420] bg-no-repeat ${ring ? "ring-2 ring-white" : ""}`}
        style={{ width: size, height: size, backgroundImage: `url(${pic[0]})`, backgroundSize: "115% auto", backgroundPosition: "50% 18%" }}
      />
    );
  const initials = name.split(" ").map((w) => w[0]).join("").slice(0, 2);
  return (
    <span className={`flex flex-none items-center justify-center rounded-full font-extrabold text-white ${ring ? "ring-2 ring-white" : ""}`} style={{ width: size, height: size, fontSize: size * 0.38, background: `linear-gradient(140deg, ${TONES[tone % 8]}, ${TONES[(tone + 3) % 8]})` }}>
      {initials}
    </span>
  );
}

/**
 * A photo filling its box. `live`: the slow drift of a phone held in a hand, so a still frame
 * reads as video.
 */
export function Snap({ src, pos = "50% 50%", live = false, className = "", style }: { src: string; pos?: string; live?: boolean; className?: string; style?: React.CSSProperties }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" draggable={false} decoding="async" className={`pointer-events-none absolute inset-0 h-full w-full select-none object-cover ${live ? "gx-live" : ""} ${className}`} style={{ objectPosition: pos, ...style }} />
  );
}

/** The app's icon: the Hémicycle mark (lib/brand.ts, rendered by `npm run brand`). */
export function AppIcon({ size = 40, className = "", style }: { size?: number; className?: string; style?: React.CSSProperties }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/icons/icon-${size > 96 ? 512 : 192}.png`}
      alt=""
      draggable={false}
      className={`block flex-none select-none ${className}`}
      style={{ width: size, height: size, borderRadius: size * 0.26, boxShadow: "inset 0 0 0 1px rgba(255,255,255,.06)", ...style }}
    />
  );
}

export function Emoji({ code, size = 48, className = "" }: { code: string; size?: number; className?: string }) {
  return (
    <span className={`inline-block ${className}`} style={{ width: size, height: size }}>
      <StickerView id={`noto/${code}`} size={size} />
    </span>
  );
}

/**
 * Abidjan at golden hour, drawn: towers of the Plateau, the bridge, the lagoon shimmering, palms
 * swaying and birds crossing. Used behind the first and last story and the tour's welcome.
 */
export function Skyline({ className = "", fit = "xMidYMax slice", top = 0, bottom = 300, palms = true }: { className?: string; fit?: string; top?: number; bottom?: number; palms?: boolean }) {
  const towers: [number, number, number][] = [
    [18, 60, 22], [44, 96, 26], [74, 130, 20], [98, 84, 28], [130, 160, 24], [158, 112, 30], [192, 74, 22], [218, 140, 26], [248, 98, 20], [272, 66, 28], [304, 118, 24], [330, 80, 26], [360, 54, 22],
  ];
  // The picture is drawn for 0…300; `top` and `bottom` show more sky or more lagoon, or cut a band out of it.
  const y0 = Math.min(top, 0);
  const y1 = Math.max(bottom, 300);
  return (
    <svg aria-hidden="true" viewBox={`0 ${top} 390 ${bottom - top}`} preserveAspectRatio={fit} className={className}>
      <defs>
        <linearGradient id="gx-sky" gradientUnits="userSpaceOnUse" x1="0" y1="-150" x2="0" y2="212">
          <stop offset="0" stopColor="#07160f" />
          <stop offset=".42" stopColor="#0b2a1e" />
          <stop offset=".8" stopColor="#7a3b12" />
          <stop offset="1" stopColor="#f2a14a" />
        </linearGradient>
        <radialGradient id="gx-sun" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#fff3d6" />
          <stop offset=".35" stopColor="#ffc46b" />
          <stop offset="1" stopColor="#ff9a2e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="gx-water" gradientUnits="userSpaceOnUse" x1="0" y1="212" x2="0" y2="300">
          <stop offset="0" stopColor="#c46a22" />
          <stop offset="1" stopColor="#06140e" />
        </linearGradient>
      </defs>
      <rect y={y0} width="390" height={212 - y0} fill="url(#gx-sky)" />
      {/* The sun sets in the gap above a low tower, so no crop hides it. */}
      <circle cx="286" cy="138" r="70" fill="url(#gx-sun)">
        <animate attributeName="r" values="62;76;62" dur="6s" repeatCount="indefinite" />
      </circle>
      <circle cx="286" cy="138" r="21" fill="#fff1cf" opacity=".95" />
      {towers.map(([x, h, w], i) => (
        <g key={i}>
          <rect x={x} y={210 - h} width={w} height={h} rx="2" fill={i % 3 === 0 ? "#0e3a29" : i % 3 === 1 ? "#12452f" : "#0a2f21"} />
          {Array.from({ length: Math.floor(h / 14) }).map((_, j) => (
            <rect key={j} x={x + 4} y={214 - h + j * 14} width={w - 8} height="3" rx="1" fill="#ffd18a" opacity=".3">
              <animate attributeName="opacity" values=".1;.5;.1" dur={`${3 + ((i + j) % 4)}s`} begin={`${(i * 0.37 + j * 0.21) % 3}s`} repeatCount="indefinite" />
            </rect>
          ))}
        </g>
      ))}
      {/* The bridge: deck, pylon and stays. */}
      <path d="M0 214 L390 206" stroke="#0a2a1d" strokeWidth="5" />
      <path d="M300 207 L300 150" stroke="#0a2a1d" strokeWidth="4" />
      {[-60, -40, -20, 20, 40, 60, 80].map((d) => <path key={d} d={`M300 152 L${300 + d} 208`} stroke="#0a2a1d" strokeWidth="1" opacity=".8" />)}
      <rect y="212" width="390" height={y1 - 212} fill="url(#gx-water)" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <rect key={i} x={262 - i * 6} y={222 + i * 11} width={48 + i * 12} height="2.4" rx="1.2" fill="#ffd9a0" opacity={0.7 - i * 0.1}>
          <animate attributeName="x" values={`${262 - i * 6};${252 - i * 6};${262 - i * 6}`} dur={`${2.4 + i * 0.5}s`} repeatCount="indefinite" />
        </rect>
      ))}
      {/* Palms in front, swaying. */}
      {palms && [[24, 300], [366, 300]].map(([x, y], k) => (
        <g key={k} style={{ transformOrigin: `${x}px ${y}px`, animation: `gx-sway ${5 + k}s ease-in-out infinite alternate` }}>
          <path d={`M${x} ${y} Q${x + (k ? -8 : 8)} ${y - 60} ${x + (k ? -2 : 2)} ${y - 118}`} stroke="#04100b" strokeWidth="6" fill="none" />
          {[-70, -35, 0, 35, 70, 105, 140].map((a) => (
            <path key={a} d={`M${x + (k ? -2 : 2)} ${y - 118} q${Math.cos((a * Math.PI) / 180) * 30} ${-Math.sin((a * Math.PI) / 180) * 18 - 6} ${Math.cos((a * Math.PI) / 180) * 54} ${Math.abs(Math.sin((a * Math.PI) / 180)) * 14 + 10}`} stroke="#04100b" strokeWidth="5" fill="none" strokeLinecap="round" />
          ))}
        </g>
      ))}
      {/* Birds. */}
      {[0, 1, 2].map((i) => (
        <path key={i} d="M0 0 q4 -4 8 0 q4 -4 8 0" stroke="#08190f" strokeWidth="1.6" fill="none" opacity=".8">
          <animateMotion path={`M-30 ${70 + i * 18} C 120 ${40 + i * 10}, 260 ${90 - i * 8}, 420 ${50 + i * 12}`} dur={`${14 + i * 3}s`} begin={`${i * 2.2}s`} repeatCount="indefinite" />
        </path>
      ))}
    </svg>
  );
}

/** A burst of confetti in the flag's colours, played once. */
export function Confetti({ count = 46 }: { count?: number }) {
  const bits = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const a = (i / count) * Math.PI * 2 + (i % 3) * 0.3;
        const d = 140 + ((i * 53) % 160);
        return {
          x: `${Math.cos(a) * d}px`,
          y: `${Math.sin(a) * d + 160}px`,
          r: `${(i * 97) % 720}deg`,
          c: ["#F07C00", "#ffffff", "#0A7A4A", "#3ddc97", "#ffd29b"][i % 5],
          at: `${(i % 7) * 0.04}s`,
        };
      }),
    [count],
  );
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {bits.map((b, i) => (
        <i key={i} className="gx-confetti" style={{ background: b.c, ["--x" as string]: b.x, ["--y" as string]: b.y, ["--r" as string]: b.r, ["--at" as string]: b.at } as React.CSSProperties} />
      ))}
    </div>
  );
}

/** Places something by its centre, in the drawn screen's points: what the finger aims at. */
export function At({ x, y, w, h = w, className = "", style, children }: { x: number; y: number; w: number; h?: number; className?: string; style?: React.CSSProperties; children?: React.ReactNode }) {
  return (
    <span className={`absolute flex items-center justify-center ${className}`} style={{ left: x - w / 2, top: y - h / 2, width: w, height: h, ...style }}>
      {children}
    </span>
  );
}

const SKIN: [string, string][] = [["#8d5a3b", "#6f4329"], ["#7a4a2c", "#5e3820"], ["#a36c47", "#835437"], ["#6b4226", "#54331d"]];
const HAIR = "#1c120c";

/**
 * Somebody on a video call, drawn: nobody real. Nods a little and blinks. `face` puts one of the
 * call's face effects on (the crown, the shades).
 */
export function Person({ look = 0, shirt = "#0A7A4A", face = "none", className = "", style }: { look?: number; shirt?: string; face?: "none" | "crown" | "shades"; className?: string; style?: React.CSSProperties }) {
  const [skin, shade] = SKIN[look % SKIN.length];
  const box: React.CSSProperties = { transformBox: "fill-box", transformOrigin: "50% 85%" };
  return (
    <svg aria-hidden="true" viewBox="0 0 140 190" className={className} style={style}>
      <path d="M6 190c0-44 28-62 64-62s64 18 64 62z" fill={shirt} />
      <path d="M50 131c8 12 32 12 40 0l-6-9H56z" fill={shade} />
      <g style={{ ...box, animation: "gx-nod 3.6s ease-in-out infinite" }}>
        <rect x="57" y="98" width="26" height="34" rx="11" fill={shade} />
        <ellipse cx="70" cy="70" rx="33" ry="39" fill={skin} />
        {look % 4 === 0 && <><circle cx="70" cy="24" r="15" fill={HAIR} /><path d="M35 66c-6-42 76-42 70 0-9-17-61-17-70 0z" fill={HAIR} /></>}
        {look % 4 === 1 && <path d="M37 60c0-36 66-36 66 0-10-13-56-13-66 0z" fill={HAIR} />}
        {look % 4 === 2 && <><path d="M35 64c-4-42 74-42 70 0-10-16-60-16-70 0z" fill={HAIR} /><rect x="29" y="58" width="11" height="60" rx="5.5" fill={HAIR} /><rect x="100" y="58" width="11" height="60" rx="5.5" fill={HAIR} /></>}
        {look % 4 === 3 && <><path d="M37 60c0-36 66-36 66 0-10-13-56-13-66 0z" fill={HAIR} /><path d="M42 82c2 34 54 34 56 0-8 16-48 16-56 0z" fill={HAIR} opacity=".9" /></>}
        <g style={{ transformBox: "fill-box", transformOrigin: "50% 50%", animation: "gx-blink 4.2s ease-in-out infinite" }}>
          <ellipse cx="57" cy="72" rx="3.4" ry="3.8" fill={HAIR} />
          <ellipse cx="83" cy="72" rx="3.4" ry="3.8" fill={HAIR} />
        </g>
        <path d="M57 89q13 11 26 0" stroke={look % 4 === 3 ? "#f5e9dc" : HAIR} strokeWidth="3" fill="none" strokeLinecap="round" />
        {face === "crown" && <text key="crown" x="70" y="36" fontSize="46" textAnchor="middle" style={{ transformBox: "fill-box", transformOrigin: "50% 100%", animation: "gx-pop .5s cubic-bezier(.34,1.56,.64,1) both" }}>👑</text>}
        {face === "shades" && <text key="shades" x="70" y="88" fontSize="50" textAnchor="middle" style={{ transformBox: "fill-box", transformOrigin: "50% 50%", animation: "gx-pop .5s cubic-bezier(.34,1.56,.64,1) both" }}>🕶️</text>}
      </g>
    </svg>
  );
}
