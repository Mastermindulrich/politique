"use client";

import { useCallback, useEffect, useRef } from "react";
import { haptic } from "@/lib/haptics";

/** Width of the delete button that a short swipe leaves showing. */
export const SWIPE_OPEN = 72;
/** Thrown to the left faster than this (px per ms), the row is deleted from wherever it was. */
const THROW = 0.6;

const EASE = "cubic-bezier(.22,1,.36,1)";

/** One row open at a time, like a mail app: touching anything else closes it. */
let openRow: (() => void) | null = null;
/** When a touch elsewhere last closed an open row: that touch closes, and does nothing more. */
let closedAt = 0;

/** The red behind the row is a rounded shape set in from the edges, as wide as the row has moved. */
const GAP = 6;
const shape = (w: number, reveal: number) => `inset(${GAP}px ${GAP}px ${GAP}px ${Math.max(w - reveal + GAP, GAP)}px round 18px)`;

type Slide = {
  id: number;
  x0: number;
  y0: number;
  /** Where the row was resting when the finger came down: 0, or -SWIPE_OPEN. */
  from: number;
  /** wait: not moved yet. slide: the row is under the finger. native: the page is scrolling, hands off. */
  mode: "wait" | "slide" | "native";
  /** Row width, and how far left the row has to be for letting go to delete it. */
  w: number;
  at: number;
  x: number;
  armed: boolean;
  trail: { t: number; x: number }[];
};

/**
 * Swipe a row to the left to delete it.
 *
 * The row stays under the finger the whole way, point for point. A short swipe leaves a delete
 * button showing; a long one, or a throw, deletes; anything less springs back. The bin shows when
 * letting go would delete: it jumps to the finger's side of the red and the phone ticks.
 *
 * Touch events, not pointer events (see useSheetDrag in sheet.tsx): the phone takes a pointer
 * gesture away the moment it could be a scroll and reports the finger as lifted, so the row used
 * to stop after a few points and snap, which read as two positions and nothing in between.
 *
 * `li` is the list item, `row` the part that moves, `under` the red layer behind it and `bin` the
 * button inside that layer. `onDelete` runs the moment the delete is decided, `onGone` once the
 * row has left the screen and its place has closed up.
 */
export function useSwipeDelete({
  li,
  row,
  under,
  bin,
  onDelete,
  onGone,
}: {
  li: React.RefObject<HTMLElement | null>;
  row: React.RefObject<HTMLElement | null>;
  under: React.RefObject<HTMLElement | null>;
  bin: React.RefObject<HTMLElement | null>;
  onDelete: () => void;
  onGone: () => void;
}) {
  const cb = useRef({ onDelete, onGone });
  cb.current = { onDelete, onGone };
  /** Where the row rests now, whether it is on its way out, and when a slide last ended. */
  const state = useRef({ rest: 0, leaving: false, slidAt: 0 });
  const api = useRef<{ settle: (to: number) => void; leave: (slide: boolean) => void } | null>(null);

  useEffect(() => {
    const item = li.current;
    const el = row.current;
    const red = under.current;
    const btn = bin.current;
    if (!item || !el || !red || !btn) return;
    const st = state.current;
    let s: Slide | null = null;
    let frame = 0;
    let binTimer = 0;
    let hideTimer = 0;
    const timers: number[] = [];

    /** The bin sits in the middle of the red while it is narrow, then at its right, then by the finger. */
    const placeBin = (reveal: number, armed: boolean) => {
      const p = Math.min(Math.max(reveal / SWIPE_OPEN, 0), 1);
      const shift = armed ? -(reveal - SWIPE_OPEN) : reveal < SWIPE_OPEN ? (SWIPE_OPEN - reveal) / 2 : 0;
      btn.style.transform = `translate3d(${shift}px,0,0) scale(${0.6 + 0.4 * p})`;
      btn.style.opacity = String(Math.min(p * 1.6, 1));
    };

    const place = (x: number, armed = false, w = item.offsetWidth) => {
      el.style.transform = x === 0 ? "" : `translate3d(${x}px,0,0)`;
      red.style.visibility = x < 0 ? "visible" : "hidden";
      red.style.clipPath = shape(w, -x);
      placeBin(-x, armed);
    };

    const paint = () => {
      frame = 0;
      if (s?.mode === "slide") place(s.x, s.armed, s.w);
    };

    const close = () => settle(0);

    const settle = (to: number) => {
      if (st.leaving) return;
      st.rest = to;
      window.clearTimeout(hideTimer);
      el.style.transition = `transform .42s ${EASE}`;
      red.style.transition = `clip-path .42s ${EASE}`;
      btn.style.transition = `transform .42s ${EASE}, opacity .2s ease`;
      // The red stays until the row has covered it again.
      el.style.transform = to === 0 ? "" : `translate3d(${to}px,0,0)`;
      red.style.clipPath = shape(item.offsetWidth, -to);
      placeBin(-to, false);
      if (to === 0) {
        hideTimer = window.setTimeout(() => (red.style.visibility = "hidden"), 430);
        if (openRow === close) openRow = null;
      } else {
        red.style.visibility = "visible";
        openRow = close;
      }
      item.toggleAttribute("data-swipe-open", to !== 0);
    };

    /** Off the screen to the left (or simply fading, for the button), then its place closes up. */
    const leave = (slide: boolean, speed = 0) => {
      if (st.leaving) return;
      st.leaving = true;
      if (openRow === close) openRow = null;
      window.clearTimeout(hideTimer);
      cb.current.onDelete();
      const w = item.offsetWidth;
      const h = item.offsetHeight;
      let out = 0;
      if (slide) {
        const now = el.getBoundingClientRect().left - item.getBoundingClientRect().left;
        // Leaves at the speed it was thrown, within reason.
        out = Math.round(Math.min(Math.max((w + now) / Math.max(speed, 1.6), 110), 260));
        red.style.visibility = "visible";
        red.style.transition = `clip-path ${out}ms cubic-bezier(.3,.6,.4,1)`;
        red.style.clipPath = shape(w, w);
        el.style.transition = `transform ${out}ms cubic-bezier(.3,.6,.4,1)`;
        el.style.transform = `translate3d(${-w}px,0,0)`;
        btn.style.transition = `transform ${out}ms cubic-bezier(.3,.6,.4,1), opacity .15s ease`;
        btn.style.transform = `translate3d(${-(w - SWIPE_OPEN)}px,0,0) scale(1)`;
        btn.style.opacity = "1";
      } else {
        out = 120;
        el.style.transition = "opacity .12s ease";
        el.style.opacity = "0";
      }
      timers.push(
        window.setTimeout(() => {
          item.style.height = `${h}px`;
          item.style.overflow = "hidden";
          void item.offsetHeight;
          item.style.transition = "height .26s cubic-bezier(.3,0,.2,1), opacity .22s ease, border-width .26s";
          item.style.height = "0px";
          item.style.opacity = "0";
          item.style.borderBottomWidth = "0px";
        }, out),
        window.setTimeout(() => cb.current.onGone(), out + 270),
      );
    };

    api.current = { settle, leave };

    const onStart = (e: TouchEvent) => {
      if (s?.mode === "slide") return;
      s = null;
      if (st.leaving || e.touches.length !== 1) return;
      const t = e.touches[0];
      s = { id: t.identifier, x0: t.clientX, y0: t.clientY, from: st.rest, mode: "wait", w: 1, at: 1, x: st.rest, armed: false, trail: [] };
    };

    const onMove = (e: TouchEvent) => {
      if (!s || s.mode === "native") return;
      const id = s.id;
      const t = Array.from(e.touches).find((x) => x.identifier === id);
      if (!t) return;
      if (s.mode === "wait") {
        const dx = t.clientX - s.x0;
        const dy = t.clientY - s.y0;
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // Up and down is the page scrolling. A closed row only opens to the left.
        if (Math.abs(dx) <= Math.abs(dy) || (dx > 0 && s.from === 0) || !e.cancelable) {
          s.mode = "native";
          return;
        }
        s.mode = "slide";
        // Counted from here, so the row does not jump by the few points already travelled.
        s.x0 = t.clientX;
        s.w = Math.max(item.offsetWidth, 1);
        s.at = Math.min(Math.max(s.w * 0.5, 150), 240);
        if (openRow && openRow !== close) openRow();
        window.clearTimeout(hideTimer);
        el.style.transition = "none";
        el.style.willChange = "transform";
        red.style.transition = "none";
        btn.style.transition = "opacity .12s ease";
      }
      e.preventDefault();
      // Ours now: the pull-to-refresh watching the whole page must not read it as a pull.
      e.stopPropagation();
      const raw = s.from + (t.clientX - s.x0);
      // To the right of its place it gives a little, like a rubber band.
      s.x = raw > 0 ? Math.pow(raw, 0.6) : Math.max(raw, -s.w);
      const armed = s.armed ? -s.x > s.at - 14 : -s.x >= s.at;
      if (armed !== s.armed) {
        s.armed = armed;
        haptic(armed ? "rigid" : "selection");
        // The bin glides to its new side instead of jumping there.
        btn.style.transition = `transform .22s ${EASE}, opacity .12s ease`;
        window.clearTimeout(binTimer);
        binTimer = window.setTimeout(() => (btn.style.transition = "opacity .12s ease"), 230);
      }
      s.trail.push({ t: e.timeStamp, x: t.clientX });
      if (s.trail.length > 8) s.trail.shift();
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const onEnd = (e: TouchEvent) => {
      const g = s;
      if (!g) return;
      // Another finger lifted; ours is still down.
      if (Array.from(e.touches).some((x) => x.identifier === g.id)) return;
      s = null;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (g.mode !== "slide") return;
      window.clearTimeout(binTimer);
      el.style.willChange = "";
      st.slidAt = performance.now();
      place(g.x, g.armed, g.w);
      // Speed over the finger's last tenth of a second: a long swipe that ends in a pause is not a throw.
      const last = g.trail[g.trail.length - 1];
      const from = last ? (g.trail.find((p) => last.t - p.t <= 100) ?? last) : null;
      const paused = !last || e.timeStamp - last.t > 90;
      const v = !paused && from && last.t > from.t ? (last.x - from.x) / (last.t - from.t) : 0;
      const reveal = -g.x;
      if (e.type === "touchcancel") return settle(g.from);
      if ((g.armed && v < 0.3) || (v < -THROW && reveal > 24)) return leave(true, Math.abs(v));
      if (v > 0.3) return settle(0);
      settle(reveal > SWIPE_OPEN * 0.55 || (v < -0.15 && reveal > 16) ? -SWIPE_OPEN : 0);
    };

    /** A touch anywhere else puts an open row back. */
    const onOutside = (e: TouchEvent) => {
      if (st.rest === 0 || st.leaving || (e.target instanceof Node && item.contains(e.target))) return;
      closedAt = performance.now();
      settle(0);
    };

    item.addEventListener("touchstart", onStart, { passive: true });
    item.addEventListener("touchmove", onMove, { passive: false });
    item.addEventListener("touchend", onEnd, { passive: true });
    item.addEventListener("touchcancel", onEnd, { passive: true });
    document.addEventListener("touchstart", onOutside, { passive: true, capture: true });
    return () => {
      item.removeEventListener("touchstart", onStart);
      item.removeEventListener("touchmove", onMove);
      item.removeEventListener("touchend", onEnd);
      item.removeEventListener("touchcancel", onEnd);
      document.removeEventListener("touchstart", onOutside, { capture: true });
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(binTimer);
      window.clearTimeout(hideTimer);
      timers.forEach((t) => window.clearTimeout(t));
      if (openRow === close) openRow = null;
      api.current = null;
    };
  }, [li, row, under, bin]);

  return {
    /** Delete from a button: the row fades and its place closes up. */
    dismiss: useCallback(() => api.current?.leave(false), []),
    /** Delete from the button under the row: the row carries on off the screen. */
    confirm: useCallback(() => api.current?.leave(true), []),
    /**
     * For the row's own link: a tap that ends a swipe, lands on an open row, or closes another
     * row that was open, is not a visit. An open row closes instead, as it does in a mail app.
     */
    guard: useCallback((e: React.MouseEvent) => {
      const st = state.current;
      const now = performance.now();
      if (st.rest === 0 && now - st.slidAt > 350 && now - closedAt > 700) return;
      e.preventDefault();
      if (st.rest !== 0) api.current?.settle(0);
    }, []),
  };
}
