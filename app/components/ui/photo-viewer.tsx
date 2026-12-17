"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { haptic } from "@/lib/haptics";
import { useOverlayHistory, useScrollLock } from "./sheet";
import { useCalls } from "../call/call-context";

/** `light`: a smaller copy of the same photo (display copy), shown while the full one is not needed. */
export type Shot = { url: string; alt?: string | null; light?: string | null };

type Lang = "fr" | "en";

const L = {
  fr: { close: "Fermer", count: (i: number, n: number) => `${i} sur ${n}`, photos: "Photos" },
  en: { close: "Close", count: (i: number, n: number) => `${i} of ${n}`, photos: "Photos" },
};

const MAX_ZOOM = 4;
const TAP_ZOOM = 2.5;
/** How far the photo must be pulled down before letting go closes the viewer. */
const CLOSE_DISTANCE = 110;

/**
 * Memory (2026-12-17, a video call that died when a photo was opened): an iPhone photo of 24
 * megapixels takes about 100 MB once decoded, and the viewer used to put every photo of the
 * message on the page at full size at once. On top of a video call, iOS then killed the page to
 * free memory, the app reloaded it and the call was lost. Now only the photo on screen and its two
 * neighbours have an <img>; the neighbours show the light copy; and during a call the photo on
 * screen shows the light copy too, until the person zooms in.
 */

/**
 * Full-screen photos, the way the phone's own gallery shows them: swipe sideways between them,
 * pinch or double-tap to come closer, pull down to put them away. The close button sits below the
 * status bar instead of under it.
 */
export function PhotoViewer({
  images,
  index = 0,
  lang,
  onClose,
  onShow,
  onSave,
  saveLabel,
}: {
  images: Shot[];
  index?: number;
  lang: Lang;
  onClose: () => void;
  /** The photo now on screen, by its place in `images`. */
  onShow?: (i: number) => unknown;
  /** A save button at the top left, for the photo on screen. */
  onSave?: (i: number) => void;
  saveLabel?: string;
}) {
  const l = L[lang];
  const [mounted, setMounted] = useState(false);
  const [cur, setCur] = useState(index);
  // While a photo is magnified the sideways pager steps aside, so a pan is never read as a swipe.
  const [zoomed, setZoomed] = useState(false);
  const pager = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const { busy: inCall } = useCalls();

  useEffect(() => setMounted(true), []);
  const showRef = useRef(onShow);
  showRef.current = onShow;
  // Braces matter: whatever onShow returns must not become this effect's cleanup. The DM viewer's
  // onShow returns a Promise (the photo being fetched for Save), and React then called that
  // Promise as a cleanup when the viewer closed or the photo changed, which threw and took down
  // the whole page ("u is not a function", the error page after swiping a photo away).
  useEffect(() => {
    try {
      void showRef.current?.(cur);
    } catch {}
  }, [cur]);
  useScrollLock(true);
  useOverlayHistory(true, onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Open on the photo that was tapped, without animating there from the first one.
  useEffect(() => {
    const el = pager.current;
    if (!el || opened.current) return;
    opened.current = true;
    el.scrollLeft = index * el.clientWidth;
  }, [mounted, index]);

  const onScroll = () => {
    const el = pager.current;
    if (!el || !el.clientWidth) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== cur && i >= 0 && i < images.length) {
      setCur(i);
      haptic("selection");
    }
  };

  /** The pull down: the photo follows the finger and the black behind it thins out. */
  const drag = useCallback((dy: number) => {
    const el = root.current;
    if (!el) return;
    el.style.transition = "none";
    el.style.transform = `translate3d(0,${dy}px,0)`;
    el.style.opacity = String(Math.max(0.3, 1 - dy / 480));
  }, []);

  const dragEnd = useCallback(
    (dy: number) => {
      const el = root.current;
      if (dy > CLOSE_DISTANCE) return onClose();
      if (!el) return;
      el.style.transition = "transform .24s cubic-bezier(.2,.8,.2,1), opacity .24s ease";
      el.style.transform = "";
      el.style.opacity = "";
    },
    [onClose],
  );

  if (!mounted) return null;

  return createPortal(
    <div ref={root} role="dialog" aria-modal="true" aria-label={l.photos} className="fade-in fixed inset-0 z-[90] bg-black">
      <div
        ref={pager}
        onScroll={onScroll}
        className={`flex h-full w-full snap-x snap-mandatory overscroll-contain ${zoomed ? "overflow-hidden" : "overflow-x-auto"} no-scrollbar`}
      >
        {images.map((m, i) => (
          <Slide
            key={`${m.url}-${i}`}
            shot={m}
            show={Math.abs(i - cur) <= 1 ? (i === cur ? (inCall ? "light-until-zoom" : "full") : "light") : "none"}
            pager={pager}
            onDrag={drag}
            onDragEnd={dragEnd}
            onZoom={(on) => i === cur && setZoomed(on)}
          />
        ))}
      </div>

      {images.length > 1 && (
        <p
          aria-live="polite"
          className="pointer-events-none absolute inset-x-0 text-center text-[13px] font-semibold tabular-nums text-white/80"
          style={{ top: "calc(env(safe-area-inset-top) + 18px)" }}
        >
          {l.count(cur + 1, images.length)}
        </p>
      )}

      {onSave && (
        <button
          type="button"
          aria-label={saveLabel}
          title={saveLabel}
          onClick={() => {
            haptic("light");
            onSave(cur);
          }}
          className="icon-btn absolute left-3 h-11 w-11 bg-white/15 text-white hover:bg-white/25 hover:text-white active:bg-white/30"
          style={{ top: "calc(env(safe-area-inset-top) + 8px)" }}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 19h14" />
          </svg>
        </button>
      )}

      <button
        type="button"
        aria-label={l.close}
        onClick={onClose}
        className="icon-btn absolute right-3 h-11 w-11 bg-white/15 text-white hover:bg-white/25 hover:text-white active:bg-white/30"
        style={{ top: "calc(env(safe-area-inset-top) + 8px)" }}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>,
    document.body,
  );
}

type Pose = { scale: number; x: number; y: number };

/**
 * One photo. It holds its own zoom and position, because each photo in the pager is magnified on
 * its own and the gesture must stay on the finger, which means writing the transform directly
 * rather than going through React on every move. The photo itself takes no browser gesture
 * (touch-action: none), so the sideways swipe between photos is carried out here as well: nothing
 * else can tell a pinch, a pan, a pull down and a swipe apart.
 */
function Slide({
  shot,
  show,
  pager,
  onDrag,
  onDragEnd,
  onZoom,
}: {
  shot: Shot;
  /** Which picture to load: none (far from the one on screen), the light copy, or the original. */
  show: "none" | "light" | "light-until-zoom" | "full";
  pager: React.RefObject<HTMLDivElement | null>;
  onDrag: (dy: number) => void;
  onDragEnd: (dy: number) => void;
  onZoom: (on: boolean) => void;
}) {
  const img = useRef<HTMLImageElement>(null);
  const pose = useRef<Pose>({ scale: 1, x: 0, y: 0 });
  // Once magnified, the original stays (zooming back out must not swap the picture again).
  const [sharp, setSharp] = useState(false);
  const zoomed = (on: boolean) => {
    if (on && !sharp) setSharp(true);
    onZoom(on);
  };
  const src = show === "none" ? null : show === "full" || (show === "light-until-zoom" && sharp) ? shot.url : shot.light || shot.url;
  const points = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; scale: number } | null>(null);
  const pan = useRef<{ x: number; y: number; from: Pose } | null>(null);
  /** A one-finger gesture at full size: sideways between photos, or down to put them away. */
  const swipe = useRef<{ x: number; y: number; axis: "x" | "y" | null; scroll: number; dy: number; trail: { t: number; x: number }[] } | null>(null);
  const lastTap = useRef(0);

  const paint = (animate: boolean) => {
    const el = img.current;
    if (!el) return;
    el.style.transition = animate ? "transform .22s cubic-bezier(.2,.8,.2,1)" : "none";
    el.style.transform = `translate3d(${pose.current.x}px,${pose.current.y}px,0) scale(${pose.current.scale})`;
  };

  const zoomTo = (scale: number) => {
    const next = Math.min(MAX_ZOOM, Math.max(1, scale));
    pose.current = next === 1 ? { scale: 1, x: 0, y: 0 } : { ...pose.current, scale: next };
    paint(true);
    zoomed(next > 1);
  };

  const down = (e: React.PointerEvent) => {
    points.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {}
    if (points.current.size === 2) {
      const [a, b] = [...points.current.values()];
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, scale: pose.current.scale };
      pan.current = null;
      swipe.current = null;
      return;
    }
    if (points.current.size !== 1) return;
    if (pose.current.scale > 1) pan.current = { x: e.clientX, y: e.clientY, from: { ...pose.current } };
    else swipe.current = { x: e.clientX, y: e.clientY, axis: null, scroll: pager.current?.scrollLeft ?? 0, dy: 0, trail: [] };
  };

  const move = (e: React.PointerEvent) => {
    if (!points.current.has(e.pointerId)) return;
    points.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && points.current.size >= 2) {
      const [a, b] = [...points.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      pose.current.scale = Math.min(MAX_ZOOM, Math.max(1, (pinch.current.scale * dist) / pinch.current.dist));
      paint(false);
      zoomed(pose.current.scale > 1);
      return;
    }
    if (pan.current) {
      pose.current.x = pan.current.from.x + (e.clientX - pan.current.x);
      pose.current.y = pan.current.from.y + (e.clientY - pan.current.y);
      paint(false);
      return;
    }
    const s = swipe.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    // The first clear movement decides what the gesture is, and it keeps that meaning.
    if (!s.axis) {
      if (Math.hypot(dx, dy) < 8) return;
      s.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    }
    if (s.axis === "x") {
      if (pager.current) pager.current.scrollLeft = s.scroll - dx;
      s.trail.push({ t: e.timeStamp, x: e.clientX });
      if (s.trail.length > 8) s.trail.shift();
      return;
    }
    s.dy = Math.max(0, dy);
    onDrag(s.dy);
  };

  const up = (e: React.PointerEvent) => {
    const wasPinching = Boolean(pinch.current);
    const s = swipe.current;
    points.current.delete(e.pointerId);
    if (points.current.size < 2) pinch.current = null;
    pan.current = null;
    swipe.current = null;

    if (s?.axis === "x") {
      const el = pager.current;
      if (el && el.clientWidth) {
        const dx = e.clientX - s.x;
        const page = Math.round(s.scroll / el.clientWidth);
        // A fifth of the screen is enough to turn the page, and so is a flick; anything less
        // springs back. The speed is the finger's over its last tenth of a second.
        const last = s.trail[s.trail.length - 1];
        const from = last ? (s.trail.find((p) => last.t - p.t <= 100) ?? last) : null;
        const v = last && from && last.t > from.t && e.timeStamp - last.t < 90 ? (last.x - from.x) / (last.t - from.t) : 0;
        const flick = Math.abs(v) > 0.35 && Math.sign(v) === Math.sign(dx) && Math.abs(dx) > 16;
        const far = Math.abs(dx) > el.clientWidth * 0.2;
        const step = far || flick ? (dx < 0 ? 1 : -1) : 0;
        el.scrollTo({ left: Math.max(0, page + step) * el.clientWidth, behavior: "smooth" });
      }
      lastTap.current = 0;
      return;
    }
    if (s?.axis === "y") {
      onDragEnd(s.dy);
      lastTap.current = 0;
      return;
    }
    if (wasPinching) {
      if (pose.current.scale < 1.05) zoomTo(1);
      return;
    }
    // Two quick taps come closer, two more go back, as on the phone's own photos.
    const now = e.timeStamp;
    if (now - lastTap.current < 300) {
      haptic("light");
      zoomTo(pose.current.scale > 1 ? 1 : TAP_ZOOM);
      lastTap.current = 0;
    } else lastTap.current = now;
  };

  return (
    <div className="flex h-full w-full flex-none snap-center items-center justify-center overflow-hidden">
      {src && <img
        ref={img}
        src={src}
        alt={shot.alt ?? ""}
        decoding="async"
        draggable={false}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="max-h-full max-w-full select-none object-contain"
        style={{ touchAction: "none" }}
      />}
    </div>
  );
}
