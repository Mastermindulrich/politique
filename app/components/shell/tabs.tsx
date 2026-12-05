"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { haptic } from "@/lib/haptics";

type Item = { href: string; label: string; on: boolean; phoneOnly?: boolean };
type Side = "left" | "right";

/**
 * What a tap or a swipe has started and the next screen has to finish: which side the new content
 * comes from, the placeholder that may already be standing in for it, the content that was sent
 * away, and the moment the slide under way will be over. One at a time for the whole page.
 */
type Handoff = { from: Side; ghost: HTMLElement | null; until: number; panels: HTMLElement[]; main: HTMLElement | null; stop: (() => void) | null };
let handoff: Handoff | null = null;

const SLIDE_MS = 260;
const SLIDE = `transform ${SLIDE_MS}ms cubic-bezier(0.22, 0.8, 0.3, 1), opacity ${SLIDE_MS}ms ease`;
const useIso = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The strip's own block inside <main> (the strip itself, or the header it sits in). */
function hostOf(strip: HTMLElement, main: Element): HTMLElement {
  let host: HTMLElement = strip;
  while (host.parentElement && host.parentElement !== main) host = host.parentElement;
  return host;
}

/** Everything on screen below a strip: what follows the strip's block inside <main>. */
function panelsAfter(strip: HTMLElement): HTMLElement[] {
  const main = strip.closest("main");
  if (!main) return [];
  const out: HTMLElement[] = [];
  for (let el = hostOf(strip, main).nextElementSibling; el; el = el.nextElementSibling) if (el instanceof HTMLElement) out.push(el);
  return out;
}

/** True when the touch started on something that scrolls sideways itself or takes text. */
function ownsSideways(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (el.matches("input, textarea, select, video, [contenteditable='true'], [data-no-swipe], [role='dialog'], [role='slider']")) return true;
    if (el instanceof HTMLElement && el.tagName !== "MAIN" && el.scrollWidth > el.clientWidth + 2) {
      const o = getComputedStyle(el).overflowX;
      if (o === "auto" || o === "scroll") return true;
    }
  }
  return false;
}

/**
 * The stand-in for a screen that has not arrived yet: a few grey rows in the shape of a list, in a
 * window fixed under the strip. It slides in beside the content that is leaving, so a swipe never
 * opens onto an empty page while the server answers. The outer box stays put and clips; the rows
 * inside it are what moves.
 */
function makeGhost(strip: HTMLElement): HTMLElement | null {
  const main = strip.closest("main");
  if (!main) return null;
  const box = main.getBoundingClientRect();
  const top = Math.max(hostOf(strip, main).getBoundingClientRect().bottom, 0);
  const g = document.createElement("div");
  g.setAttribute("aria-hidden", "true");
  g.className = "tab-ghost";
  g.style.top = `${top}px`;
  g.style.left = `${box.left}px`;
  g.style.width = `${box.width}px`;
  const row = (third: boolean) =>
    `<div class="flex gap-3 border-b border-line px-4 py-4"><div class="skeleton h-10 w-10 flex-none !rounded-full"></div><div class="min-w-0 flex-1"><div class="skeleton h-3.5 w-40"></div><div class="skeleton mt-3 h-3.5 w-full"></div><div class="skeleton mt-2 h-3.5 w-[82%]"></div>${third ? '<div class="skeleton mt-2 h-3.5 w-[55%]"></div>' : ""}<div class="mt-4 flex max-w-xs justify-between"><div class="skeleton h-4 w-9"></div><div class="skeleton h-4 w-9"></div><div class="skeleton h-4 w-9"></div><div class="skeleton h-4 w-9"></div></div></div></div>`;
  g.innerHTML = `<div>${[true, false, true, false, true, false, true].map(row).join("")}</div>`;
  document.body.appendChild(g);
  return g;
}
const rowsOf = (ghost: HTMLElement) => ghost.firstElementChild as HTMLElement;

function clearPanel(el: HTMLElement) {
  el.style.transition = "";
  el.style.transform = "";
  el.style.opacity = "";
  el.classList.remove("tab-in-left", "tab-in-right", "tab-in-fade");
}

function dropGhost(ghost: HTMLElement | null, fade = false) {
  if (!ghost) return;
  if (!fade) return ghost.remove();
  ghost.style.transition = "opacity .2s ease";
  ghost.style.opacity = "0";
  window.setTimeout(() => ghost.remove(), 220);
}

/** While content slides sideways it must not widen the page, nor spill over the columns beside it. */
const clip = (main: HTMLElement | null, on: boolean) => {
  if (main) main.style.overflowX = on ? "clip" : "";
};

/**
 * Tab strip inside a page (feed, profile, official). Like X: the green bar is as wide as the
 * label, the strip scrolls sideways instead of wrapping when the labels don't fit.
 *
 * Liquid Glass motion, the way tabs move on iOS 26/27:
 * - Tap a tab: the green bar slides to it at once, without waiting for the server. If the next
 *   screen is not there within a moment, the old one slides away and a placeholder slides in.
 * - Swipe the content sideways: it moves with the finger, the bar travelling between the two
 *   labels and the next screen's placeholder coming in beside it. Let go past a quarter of the
 *   width, or flick, and the next tab opens; otherwise everything springs back.
 * The next tab is asked from the server the moment the finger shows where it is going, so it is
 * usually ready by the time the slide ends.
 */
export function Tabs({ label, items, className = "" }: { label: string; items: Item[]; className?: string }) {
  const router = useRouter();
  const nav = useRef<HTMLElement>(null);
  const ink = useRef<HTMLSpanElement>(null);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const current = items.findIndex((x) => x.on);
  const [pending, setPending] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const shown = pending ?? current;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const activeKey = items.map((x) => `${x.href}${x.on ? "*" : ""}`).join("|");

  /** Puts the green bar under label i, or part of the way to another label while a swipe is under way. */
  const inkAt = (i: number, toward = i, t = 0) => {
    const a = labels.current[i];
    const b = labels.current[toward] ?? a;
    const el = ink.current;
    if (!el) return;
    if (!a || !b || !a.offsetWidth) {
      el.style.opacity = "0";
      return;
    }
    const x = a.offsetLeft + (b.offsetLeft - a.offsetLeft) * t;
    const w = a.offsetWidth + (b.offsetWidth - a.offsetWidth) * t;
    // The first time, the bar is simply there: it must not slide in from the corner of the page.
    const first = el.style.opacity !== "1";
    if (first) el.classList.add("is-placing");
    el.style.opacity = "1";
    el.style.width = `${w}px`;
    el.style.transform = `translate3d(${x}px,0,0)`;
    if (first) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove("is-placing")));
  };

  useEffect(() => setReady(true), []);
  useIso(() => inkAt(shown), [shown, activeKey, ready]);
  useEffect(() => {
    if (!nav.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => inkAt(shownRef.current));
    ro.observe(nav.current);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The old screen leaves by one side while the placeholder comes in by the other. */
  const slideAway = (h: Handoff, strip: HTMLElement) => {
    const main = strip.closest("main") as HTMLElement | null;
    const width = main?.getBoundingClientRect().width ?? window.innerWidth;
    const out = h.from === "right" ? -width : width;
    h.main = main;
    clip(main, true);
    if (!h.panels.length) h.panels = panelsAfter(strip);
    if (!h.ghost) {
      h.ghost = makeGhost(strip);
      if (h.ghost) {
        rowsOf(h.ghost).style.transform = `translate3d(${-out}px,0,0)`;
        void h.ghost.offsetWidth;
      }
    }
    for (const el of h.panels) {
      el.style.transition = SLIDE;
      el.style.transform = `translate3d(${out}px,0,0)`;
      el.style.opacity = "0";
    }
    if (h.ghost) {
      const rows = rowsOf(h.ghost);
      rows.style.transition = SLIDE;
      rows.style.transform = "translate3d(0,0,0)";
    }
    h.until = performance.now() + SLIDE_MS;
    // If the next screen never arrives (no network), give the old one back.
    window.setTimeout(() => giveBack(h), 9000);
  };

  /** Puts back the screen that was sent away: the next one never came, or the tap was taken back. */
  const giveBack = (h: Handoff) => {
    if (handoff !== h) return;
    handoff = null;
    h.stop?.();
    h.panels.forEach((el) => el.isConnected && clearPanel(el));
    dropGhost(h.ghost, true);
    clip(h.main, false);
    setPending(null);
  };

  /**
   * Makes sure a tab change that has all it needs does land.
   *
   * The React inside Next 15.5 can lose a wake-up: when a piece of the next screen arrives at the
   * very moment React is drawing it, the "it is here" signal is dropped (pingSuspendedRoot during
   * the render phase), and the change then waits for ever with everything already on the phone.
   * Seen 5 times out of 6 on a test page with a slow server, on the previous tab strip too, where
   * it showed as a tap that did nothing.
   *
   * The cure is to ask the router for the same tab again. It costs no request, because the answer
   * is kept in the router's memory (see warm), and it makes React draw what it has. It is done
   * right after the answer has fully arrived, and at a few later moments in case that was missed.
   * While the server is simply slow, asking again changes nothing.
   */
  const watch = (h: Handoff, href: string) => {
    h.stop?.();
    const again = () => {
      if (handoff === h) router.replace(href);
    };
    const timers = [1500, 3200, 6000].map((ms) => window.setTimeout(again, ms));
    let seen: PerformanceObserver | null = null;
    try {
      const want = new URL(href, window.location.href);
      want.searchParams.delete("_rsc");
      seen = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const got = new URL(e.name);
          if (got.pathname !== want.pathname || !got.searchParams.has("_rsc")) continue;
          got.searchParams.delete("_rsc");
          if (got.search === want.search) timers.push(window.setTimeout(again, 120), window.setTimeout(again, 500));
        }
      });
      seen.observe({ type: "resource" });
    } catch {}
    h.stop = () => {
      h.stop = null;
      timers.forEach((t) => window.clearTimeout(t));
      seen?.disconnect();
    };
  };

  // The next screen is here: forget the tap, and bring its content in.
  useEffect(() => {
    setPending(null);
    const h = handoff;
    const strip = nav.current;
    if (!h || !strip) return;
    handoff = null;
    h.stop?.();
    let landed = false;
    const land = () => {
      if (landed) return;
      landed = true;
      h.panels.forEach((el) => el.isConnected && clearPanel(el));
      for (const el of panelsAfter(strip)) {
        clearPanel(el);
        void el.offsetWidth;
        // Under a placeholder that has already slid in, the content simply appears; otherwise it
        // is the content itself that slides in from the side its tab is on.
        const cls = h.ghost ? "tab-in-fade" : h.from === "right" ? "tab-in-right" : "tab-in-left";
        el.classList.add(cls);
        el.addEventListener("animationend", () => el.classList.remove(cls), { once: true });
      }
      dropGhost(h.ghost, true);
      const main = h.main ?? (strip.closest("main") as HTMLElement | null);
      if (h.ghost) clip(main, false);
      else {
        clip(main, true);
        window.setTimeout(() => clip(main, false), 380);
      }
    };
    const wait = h.until - performance.now();
    if (wait <= 0) return land();
    const id = window.setTimeout(land, wait);
    return () => {
      window.clearTimeout(id);
      land();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  // Leaving the page with a slide still under way: nothing of it stays behind.
  useEffect(
    () => () => {
      if (!handoff) return;
      handoff.stop?.();
      dropGhost(handoff.ghost);
      clip(handoff.main, false);
      handoff = null;
    },
    [],
  );

  /** Asks the server for a tab ahead of the tap or the swipe that is about to open it. */
  const warm = (i: number) => {
    const it = itemsRef.current[i];
    if (!it || it.on) return;
    try {
      router.prefetch(it.href, { kind: PrefetchKind.FULL });
    } catch {}
  };

  // A sideways swipe on the content below the strip.
  useEffect(() => {
    const strip = nav.current;
    const main = strip?.closest("main") as HTMLElement | null;
    if (!strip || !main) return;
    type Swipe = {
      x: number;
      y: number;
      lock: "x" | "y" | null;
      dx: number;
      panels: HTMLElement[];
      order: number[];
      at: number;
      ghost: HTMLElement | null;
      width: number;
      trail: { t: number; x: number }[];
      warmed: number;
    };
    let s: Swipe | null = null;
    let frame = 0;

    const neighbour = (sw: Swipe, dx: number) => sw.order[sw.at + (dx < 0 ? 1 : -1)];
    const paint = () => {
      frame = 0;
      if (!s || s.lock !== "x") return;
      const next = neighbour(s, s.dx);
      // No tab on that side: the content gives a little, like a rubber band.
      const moved = next === undefined ? s.dx * 0.2 : s.dx;
      for (const el of s.panels) {
        el.style.transform = `translate3d(${moved}px,0,0)`;
        el.style.opacity = String(1 - Math.min(Math.abs(moved) / s.width, 1) * 0.6);
      }
      if (next === undefined) {
        if (s.ghost) s.ghost.style.visibility = "hidden";
        inkAt(current);
        return;
      }
      if (!s.ghost) s.ghost = makeGhost(strip);
      if (s.ghost) {
        s.ghost.style.visibility = "";
        rowsOf(s.ghost).style.transform = `translate3d(${moved + (moved < 0 ? s.width : -s.width)}px,0,0)`;
      }
      inkAt(current, next, Math.min(Math.abs(moved) / s.width, 1));
      if (s.warmed !== next) {
        s.warmed = next;
        warm(next);
      }
    };

    const onStart = (e: TouchEvent) => {
      s = null;
      if (e.touches.length !== 1 || current < 0 || handoff) return;
      const p = e.touches[0];
      // The screen's edges belong to the system (back gesture), and the strip scrolls by itself.
      if (p.clientX < 24 || p.clientX > window.innerWidth - 24) return;
      if (strip.contains(e.target as Node) || ownsSideways(e.target)) return;
      const order = itemsRef.current.map((_, i) => i).filter((i) => (labels.current[i]?.offsetWidth ?? 0) > 0);
      const at = order.indexOf(current);
      if (at < 0 || order.length < 2) return;
      s = { x: p.clientX, y: p.clientY, lock: null, dx: 0, panels: [], order, at, ghost: null, width: main.getBoundingClientRect().width || window.innerWidth, trail: [], warmed: -1 };
    };
    const onMove = (e: TouchEvent) => {
      if (!s || s.lock === "y") return;
      const p = e.touches[0];
      const dx = p.clientX - s.x;
      const dy = p.clientY - s.y;
      if (!s.lock) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        // Clearly sideways, or it is a scroll and none of our business.
        if (Math.abs(dx) < Math.abs(dy) * 1.5 || !e.cancelable) {
          s.lock = "y";
          return;
        }
        s.lock = "x";
        s.x = p.clientX;
        s.panels = panelsAfter(strip);
        for (const el of s.panels) el.style.transition = "none";
        ink.current?.classList.add("is-dragging");
        clip(main, true);
      }
      if (e.cancelable) e.preventDefault();
      s.dx = p.clientX - s.x;
      s.trail.push({ t: e.timeStamp, x: p.clientX });
      if (s.trail.length > 8) s.trail.shift();
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onEnd = (e: TouchEvent) => {
      const sw = s;
      s = null;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      if (!sw || sw.lock !== "x") return;
      ink.current?.classList.remove("is-dragging");
      const last = sw.trail[sw.trail.length - 1];
      const from = last ? (sw.trail.find((p) => last.t - p.t <= 100) ?? last) : null;
      const v = last && from && last.t > from.t && e.timeStamp - last.t < 90 ? (last.x - from.x) / (last.t - from.t) : 0;
      const next = neighbour(sw, sw.dx);
      const flung = Math.abs(v) > 0.45 && Math.sign(v) === Math.sign(sw.dx) && Math.abs(sw.dx) > 24;
      const go = e.type !== "touchcancel" && next !== undefined && (Math.abs(sw.dx) > sw.width * 0.25 || flung);
      if (!go) {
        for (const el of sw.panels) {
          el.style.transition = SLIDE;
          el.style.transform = "";
          el.style.opacity = "";
        }
        if (sw.ghost) {
          const rows = rowsOf(sw.ghost);
          rows.style.transition = SLIDE;
          rows.style.transform = `translate3d(${sw.dx < 0 ? sw.width : -sw.width}px,0,0)`;
        }
        inkAt(current);
        const ghost = sw.ghost;
        window.setTimeout(() => {
          sw.panels.forEach((el) => (el.style.transition = ""));
          dropGhost(ghost);
          if (!handoff) clip(main, false);
        }, SLIDE_MS + 20);
        return;
      }
      haptic("selection");
      const h: Handoff = { from: sw.dx < 0 ? "right" : "left", ghost: sw.ghost, until: 0, panels: sw.panels, main, stop: null };
      handoff = h;
      slideAway(h, strip);
      setPending(next);
      warm(next);
      watch(h, itemsRef.current[next].href);
      router.replace(itemsRef.current[next].href);
    };
    main.addEventListener("touchstart", onStart, { passive: true });
    main.addEventListener("touchmove", onMove, { passive: false });
    main.addEventListener("touchend", onEnd, { passive: true });
    main.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      main.removeEventListener("touchstart", onStart);
      main.removeEventListener("touchmove", onMove);
      main.removeEventListener("touchend", onEnd);
      main.removeEventListener("touchcancel", onEnd);
      if (frame) cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  return (
    <nav ref={nav} aria-label={label} className={`no-scrollbar overflow-x-auto ${className}`}>
      <div className="relative flex min-w-full">
        {items.map((x, i) => (
          <Link
            key={x.href}
            href={x.href}
            replace
            onPointerDown={() => warm(i)}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              haptic("selection");
              // Back to the tab still on screen while another was on its way: the tap is taken back.
              if (x.on) return void (handoff && giveBack(handoff));
              if (i === shown) return;
              // The link opens the tab right after this, from the answer this asks for (see watch).
              warm(i);
              // A second tab tapped while the first is on its way: the same slide, a new destination.
              if (handoff) {
                setPending(i);
                watch(handoff, x.href);
                return;
              }
              const strip = nav.current;
              const h: Handoff = { from: i > shown ? "right" : "left", ghost: null, until: 0, panels: [], main: null, stop: null };
              handoff = h;
              setPending(i);
              watch(h, x.href);
              // Still waiting after a moment: the old screen slides away rather than sit under the new tab.
              window.setTimeout(() => {
                if (handoff === h && strip?.isConnected) slideAway(h, strip);
              }, 130);
            }}
            aria-current={x.on ? "page" : undefined}
            className={`tap-row flex h-[52px] min-w-fit flex-1 items-stretch justify-center whitespace-nowrap px-4 text-[15px] active:scale-100 ${x.phoneOnly ? "sm:hidden" : ""}`}
          >
            <span ref={(el) => { labels.current[i] = el; }} className={`relative flex items-center transition-colors duration-200 ${i === shown ? "font-bold text-ink" : "font-medium text-muted"}`}>
              {x.label}
              {/* Until the page is interactive, a plain bar under the current tab; then the sliding one takes over. */}
              {!ready && x.on && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 rounded-full bg-green" />}
            </span>
          </Link>
        ))}
        <span ref={ink} aria-hidden="true" className="tabs-ink" />
      </div>
    </nav>
  );
}
