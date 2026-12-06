"use client";

import { useEffect, useRef, useState } from "react";
import type { CallStats } from "@/lib/call-session";

/**
 * Small pieces of the call screen: icons, floating reactions, signal bars and the drag-to-a-corner
 * behaviour shared by my own video tile and the minimized call.
 */

type P = { className?: string };
const svg = (p: P, children: React.ReactNode, fill = false) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke={fill ? "none" : "currentColor"} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={p.className ?? "h-6 w-6"}>
    {children}
  </svg>
);
const phonePath = "M6.6 3.5h2.3l1.4 4-1.9 1.3a12 12 0 0 0 6.8 6.8l1.3-1.9 4 1.4v2.3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z";
const line = (p: P, children: React.ReactNode) => svg(p, children);
export const CallIcons = {
  phone: (p: P) => svg(p, <path d={phonePath} />, true),
  phoneOutline: (p: P) => line(p, <path d={phonePath} />),
  hangup: (p: P) => svg(p, <path d={phonePath} transform="rotate(135 12 12)" />, true),
  video: (p: P) => line(p, <><rect x="2.5" y="6" width="13" height="12" rx="2.5" /><path d="m15.5 10.5 6-3.5v10l-6-3.5z" /></>),
  videoOff: (p: P) => line(p, <><path d="M10 6h3a2.5 2.5 0 0 1 2.5 2.5v1.5l6-3.5v10l-2-1.2" /><path d="M15.5 15.5A2.5 2.5 0 0 1 13 18H5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 5 6" /><path d="m3 3 18 18" /></>),
  mic: (p: P) => line(p, <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><path d="M12 17.5V21" /></>),
  micOff: (p: P) => line(p, <><path d="M15 10V6a3 3 0 0 0-5.7-1.3" /><path d="M9 9v2a3 3 0 0 0 4.6 2.5" /><path d="M18.5 11a6.5 6.5 0 0 1-.9 3.3M5.5 11a6.5 6.5 0 0 0 10.4 5.2" /><path d="M12 17.5V21" /><path d="m3 3 18 18" /></>),
  flip: (p: P) => line(p, <><path d="M4 8.5V7a2 2 0 0 1 2-2h2l1.5-2h5L16 5h2a2 2 0 0 1 2 2v1.5" /><path d="M20 15.5V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1.5" /><path d="m7 12-3-3.5L1 12" /><path d="m17 12 3 3.5 3-3.5" /></>),
};

export const MoreIcons = {
  minimize: (p: P) => svg(p, <><path d="M4 14h6v6" /><path d="M20 10h-6V4" /><path d="m14 10 7-7" /><path d="m3 21 7-7" /></>),
  chat: (p: P) => svg(p, <path d="M12 3.5c4.97 0 9 3.36 9 7.5s-4.03 7.5-9 7.5c-.98 0-1.92-.13-2.8-.37L4.5 20l1.2-3.6C4.03 15.03 3 13.1 3 11c0-4.14 4.03-7.5 9-7.5z" />, true),
  dots: (p: P) => svg(p, <><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></>, true),
  speaker: (p: P) => svg(p, <><path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z" fill="currentColor" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 6a8.5 8.5 0 0 1 0 12" /></>),
  sparkles: (p: P) => svg(p, <><path d="m3.5 20.5 11-11" /><path d="m12.5 7.5 3 3" /><path d="M18 2.5l.9 2.1 2.1.9-2.1.9L18 8.5l-.9-2.1-2.1-.9 2.1-.9z" fill="currentColor" strokeWidth={1.2} /><path d="M8 3l.5 1.2L9.7 4.7 8.5 5.2 8 6.4l-.5-1.2-1.2-.5 1.2-.5z" fill="currentColor" strokeWidth={1} /><path d="M19.5 13l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5z" fill="currentColor" strokeWidth={1} /></>),
  bulb: (p: P) => svg(p, <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z" /></>),
  wand: (p: P) => svg(p, <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8" /><path d="M9 9.5h.01M15 9.5h.01" strokeWidth={2.6} /><path d="M19.5 3.5l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5z" fill="currentColor" strokeWidth={1} /></>),
  back: (p: P) => svg(p, <path d="m15 5-7 7 7 7" />),
  screen: (p: P) => svg(p, <><rect x="3" y="4.5" width="18" height="12" rx="2" /><path d="M8.5 20h7M12 16.5V20" /></>),
  micMode: (p: P) => svg(p, <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0" /><path d="M12 17.5V21" /><path d="M2.5 8v6M21.5 8v6" /></>),
  lock: (p: P) => svg(p, <><rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="currentColor" stroke="none" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>),
  plus: (p: P) => svg(p, <><path d="M12 5v14M5 12h14" /></>),
  output: (p: P) => svg(p, <><path d="M5 16a8 8 0 1 1 14 0" /><path d="M8.5 13.5a4 4 0 1 1 7 0" /><path d="m12 15 4 6H8z" fill="currentColor" /></>),
  photo: (p: P) => svg(p, <><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.8" /><path d="m21 16-5-5-8 8" /></>),
  none: (p: P) => svg(p, <><circle cx="12" cy="12" r="8" /><path d="m6.5 17.5 11-11" /></>),
  addPerson: (p: P) => svg(p, <><circle cx="10" cy="8" r="3.6" /><path d="M3.5 20c.6-3.6 3.3-5.8 6.5-5.8 1.4 0 2.7.4 3.8 1.2" /><path d="M18 14v6M15 17h6" /></>),
  chart: (p: P) => svg(p, <><path d="M5 20V14M10 20V10M15 20V6M20 20V3" /></>),
};

/** The quick reaction row (WhatsApp-like) and the longer list behind "+". */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "👏", "😛", "🔥", "🎉"];
export const MORE_REACTIONS = [
  "😀", "😁", "🤣", "😊", "😍", "🥰", "😘", "😎", "🤩", "🥳", "😜", "🤪", "🤔", "🤫", "🙄", "😏",
  "😴", "🥺", "😭", "😡", "🤯", "😱", "🤗", "🙌", "💪", "🤝", "✌️", "👌", "👎", "💯", "✨", "🌹",
  "🇨🇮", "⚽", "🎶", "☕", "🍾", "💐", "🎂", "💔",
];
/** Reactions that burst into a small shower instead of floating alone. */
const BURST = new Set(["🎉", "❤️", "🔥", "👏", "🥳", "✨", "💯", "🌹"]);

export type FloatingReaction = { id: number; e: string; mine: boolean };

function Floater({ r }: { r: FloatingReaction }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const n = BURST.has(r.e) && !reduce ? 7 : 1;
    const h = window.innerHeight;
    const anims: Animation[] = [];
    host.querySelectorAll<HTMLSpanElement>("span").forEach((el, i) => {
      if (i >= n) {
        el.style.display = "none";
        return;
      }
      const drift = (Math.random() - 0.5) * 120;
      const rise = h * (0.42 + Math.random() * 0.22);
      const delay = i * 90;
      const big = i === 0;
      anims.push(
        el.animate(
          reduce
            ? [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }]
            : [
                { transform: "translate(0,0) scale(.4)", opacity: 0 },
                { transform: `translate(${drift * 0.2}px,-${rise * 0.15}px) scale(${big ? 1.35 : 0.9})`, opacity: 1, offset: 0.15 },
                { transform: `translate(${-drift * 0.4}px,-${rise * 0.55}px) scale(${big ? 1.1 : 0.8}) rotate(${drift / 12}deg)`, opacity: 1, offset: 0.6 },
                { transform: `translate(${drift}px,-${rise}px) scale(${big ? 1 : 0.7})`, opacity: 0 },
              ],
          { duration: reduce ? 1400 : 2600 + Math.random() * 500, delay, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" },
        ),
      );
    });
    return () => anims.forEach((a) => a.cancel());
  }, [r]);
  // Mine rise on the right, theirs on the left: you can tell at a glance who sent what.
  const left = r.mine ? 62 + ((r.id * 7) % 22) : 10 + ((r.id * 7) % 22);
  return (
    <div ref={ref} className="absolute bottom-[18%]" style={{ left: `${left}%` }} aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => (
        <span key={i} className={`absolute left-0 top-0 select-none opacity-0 drop-shadow-[0_4px_10px_rgba(0,0,0,.35)] ${i === 0 ? "text-[56px]" : "text-[30px]"}`}>
          {r.e}
        </span>
      ))}
    </div>
  );
}

/** Reactions float over everything, even when the call is minimized. */
export function ReactionsLayer({ items, label }: { items: FloatingReaction[]; label: string }) {
  const last = items[items.length - 1];
  return (
    <div className="pointer-events-none fixed inset-0 z-[96] overflow-hidden">
      {items.map((r) => (
        <Floater key={r.id} r={r} />
      ))}
      <p className="sr-only" aria-live="polite">{last && !last.mine ? `${label} ${last.e}` : ""}</p>
    </div>
  );
}

export type Level = 0 | 1 | 2 | 3;

/**
 * Reads the connection every 2 seconds while `on`: delay, lost packets since the last reading,
 * received video size and frame rate. Level 3 = good, 2 = fair, 1 = weak.
 */
export function useCallQuality(read: () => Promise<CallStats | null>, on: boolean) {
  const [q, setQ] = useState<{ level: Level; stats: CallStats | null; loss: number; kbps: number | null }>({ level: 0, stats: null, loss: 0, kbps: null });
  const prev = useRef<CallStats | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const tick = async () => {
      const s = await read();
      if (!alive || !s) return;
      const p = prev.current;
      prev.current = s;
      const dl = p ? Math.max(0, s.lost - p.lost) : 0;
      const dr = p ? Math.max(0, s.received - p.received) : 0;
      const loss = dr + dl > 0 ? (dl / (dr + dl)) * 100 : 0;
      const kbps = p && s.at > p.at ? Math.round(((s.inBytes - p.inBytes) * 8) / (s.at - p.at)) : null;
      const rtt = s.rtt ?? 0;
      const level: Level = rtt > 600 || loss > 10 ? 1 : rtt > 300 || loss > 3 ? 2 : 3;
      setQ({ level, stats: s, loss, kbps });
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [on, read]);
  return q;
}

export function Bars({ level, className = "" }: { level: Level; className?: string }) {
  const color = level === 1 ? "bg-[#FF6B6B]" : level === 2 ? "bg-[#FFC53D]" : "bg-[#3DD68C]";
  return (
    <span className={`inline-flex items-end gap-[2px] ${className}`} aria-hidden="true">
      {[0.45, 0.7, 1].map((h, i) => (
        <span key={i} className={`w-[3px] rounded-full ${level === 0 ? "bg-white/40" : i < level ? color : "bg-white/30"}`} style={{ height: `${h * 12}px` }} />
      ))}
    </span>
  );
}

export type Corner = "tl" | "tr" | "bl" | "br";

/**
 * Drag with a finger (touch events: iOS cancels pointer drags) or a mouse, then snap to the nearest
 * corner. A press that barely moves counts as a tap. Painting happens in the move handler itself.
 */
export function useDragToCorner(onCorner: (c: Corner) => void, onTap: () => void, enabled = true) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef({ onCorner, onTap });
  cb.current = { onCorner, onTap };
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let sx = 0;
    let sy = 0;
    let moved = false;
    let active = false;
    const start = (x: number, y: number) => {
      sx = x;
      sy = y;
      moved = false;
      active = true;
      el.style.transition = "none";
    };
    const move = (x: number, y: number) => {
      if (!active) return;
      const dx = x - sx;
      const dy = y - sy;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      el.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    const end = () => {
      if (!active) return;
      active = false;
      if (!moved) {
        el.style.transform = "";
        cb.current.onTap();
        return;
      }
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const corner = `${cy < window.innerHeight / 2 ? "t" : "b"}${cx < window.innerWidth / 2 ? "l" : "r"}` as Corner;
      el.style.transition = "transform .32s cubic-bezier(.2,.8,.2,1)";
      el.style.transform = "";
      cb.current.onCorner(corner);
    };
    const onButton = (e: Event) => Boolean((e.target as Element | null)?.closest?.("button"));
    const ts = (e: TouchEvent) => {
      if (onButton(e)) return;
      e.stopPropagation();
      start(e.touches[0].clientX, e.touches[0].clientY);
    };
    const tm = (e: TouchEvent) => {
      if (!active) return;
      e.preventDefault();
      move(e.touches[0].clientX, e.touches[0].clientY);
    };
    const te = (e: TouchEvent) => {
      if (!active) return;
      e.stopPropagation();
      if (!moved) e.preventDefault(); // no ghost click after a tap
      end();
    };
    const md = (e: MouseEvent) => {
      if (e.button !== 0 || onButton(e)) return;
      e.stopPropagation();
      start(e.clientX, e.clientY);
    };
    const mm = (e: MouseEvent) => move(e.clientX, e.clientY);
    const mu = () => end();
    el.addEventListener("touchstart", ts, { passive: true });
    el.addEventListener("touchmove", tm, { passive: false });
    el.addEventListener("touchend", te);
    el.addEventListener("touchcancel", te);
    el.addEventListener("mousedown", md);
    window.addEventListener("mousemove", mm);
    window.addEventListener("mouseup", mu);
    return () => {
      el.removeEventListener("touchstart", ts);
      el.removeEventListener("touchmove", tm);
      el.removeEventListener("touchend", te);
      el.removeEventListener("touchcancel", te);
      el.removeEventListener("mousedown", md);
      window.removeEventListener("mousemove", mm);
      window.removeEventListener("mouseup", mu);
    };
  }, [enabled]);
  return ref;
}
