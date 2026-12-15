"use client";

import { useEffect } from "react";
import { BAR_COVERED } from "@/lib/bar-cover";

/** Pixels of scrolling for a full fade: the bar goes and comes back under the finger, not on a timer. */
const FADE = 80;
/** Near the top of a page the bar is always there. */
const TOP = 24;
/** A page that hardly scrolls never loses its bar: there would be no way to scroll it back. */
const SHORT = 240;
/** Below this the finger has let go and the page has stopped: the bar settles one way or the other. */
const SETTLE_MS = 140;

/**
 * The phone tab bar fades away where it floats while the member reads down a page, and fades back
 * as soon as they scroll up, following the finger both ways, even within the same touch (X, Threads).
 *
 * It must never be lost. It is fully there:
 *  - at the top and at the very end of a page, and on any page too short to scroll properly
 *  - on every new screen (the hook restarts with `key`, the pathname)
 *  - while the keyboard, a sheet, a chat, or the guided tour is open
 *  - when it takes focus (keyboard, VoiceOver), or the window changes size
 *  - after a tap anywhere on the screen (Ulrich, 2026-12-08)
 * and any scroll up brings it back, one pixel per pixel. A jump the member did not make (a page
 * putting itself back where it was) does not move it. Half faded when the page stops, it finishes
 * the way the finger was going. Mostly faded, it lets taps through to the page.
 *
 * Painted straight on the element from the scroll handler, no React render. The element gets
 * --fade (0..1), which each glass layer reads as its own opacity (globals.css .tabbar-glass):
 * opacity on the bar itself would switch off the blur of the glass layers inside it.
 */
export function useScrollFade(ref: React.RefObject<HTMLElement | null>, key: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const html = document.documentElement;
    const phone = window.matchMedia("(max-width: 639px)");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    // Android's bar is docked to the bottom edge and slides off it, as Material's navigation bar
    // does; the iPhone's floating capsule fades where it is.
    const docked = html.classList.contains("android");

    // What scrolls: the page itself, or a box that fills most of the screen and scrolls on its own
    // (a page can hold its list in one). The last one the member moved is followed.
    let box: HTMLElement | null = null;
    const top = () => (box ? box.scrollTop : window.scrollY);
    // The page's length, from whichever of <html> and <body> reports more: one of them can report
    // only the screen's height, and a page read as short never lets the bar go.
    const maxY = () =>
      box ? box.scrollHeight - box.clientHeight : Math.max(0, Math.max(html.scrollHeight, document.body.scrollHeight) - window.innerHeight);
    // iOS rubber band: past either end the page bounces back, which is not the member scrolling up.
    const at = () => Math.min(Math.max(top(), 0), Math.max(maxY(), 0));
    // A class on <html> only counts when what it stands for is really on screen: a class left
    // behind by a screen that is gone must never pin the bar for good.
    const covered = () => {
      const c = html.classList;
      // The one rule for layers over the screen (lib/bar-cover.ts), kept up to date by the bar.
      if (c.contains(BAR_COVERED)) return true;
      if (c.contains("kb-open") && document.activeElement && document.activeElement !== document.body) return true;
      if (c.contains("overlay-open") && document.body.style.position === "fixed") return true;
      if (c.contains("chat-open") && document.querySelector(".chat-viewport")) return true;
      if (c.contains("guide-open") && document.querySelector(".gx-hole")) return true;
      return false;
    };
    const locked = () => !phone.matches || maxY() < SHORT || covered();
    const pageBox = (t: EventTarget | null): HTMLElement | null | undefined => {
      if (t === document || t === html || t === document.body) return null;
      if (!(t instanceof HTMLElement)) return undefined;
      if (t.closest('[role="dialog"], .chat-viewport, .edge-layer, .tab-shots, .sheet-glass')) return undefined;
      if (t.clientHeight < window.innerHeight * 0.6 || t.scrollHeight - t.clientHeight < SHORT) return undefined;
      return /(auto|scroll)/.test(getComputedStyle(t).overflowY) ? t : undefined;
    };

    let p = 0; // 0 = there, 1 = gone
    let lastY = at();
    let lastAt = 0;
    let dir = 0;
    let touching = false;
    let timer = 0;
    let told = 0;

    const paint = (glide: boolean) => {
      // The iPhone app's native glass bar (native-tab-bar.ts) fades along with this one.
      el.dispatchEvent(new CustomEvent("tabbar-fade", { detail: { p, glide } }));
      el.style.transition = glide && !still.matches ? "--fade .3s cubic-bezier(.2,.8,.2,1), transform .3s cubic-bezier(.2,.8,.2,1)" : "none";
      if (p <= 0) {
        el.style.removeProperty("--fade");
        el.style.transform = "";
        el.style.pointerEvents = "";
        delete el.dataset.faded;
        return;
      }
      if (docked) {
        el.style.transform = `translate3d(0,${(p * 100).toFixed(2)}%,0)`;
      } else {
        el.style.setProperty("--fade", (1 - p).toFixed(3));
        // A touch smaller as it goes, so it reads as stepping back rather than switching off.
        el.style.transform = `scale(${(1 - 0.06 * p).toFixed(4)})`;
      }
      el.style.pointerEvents = p > 0.6 ? "none" : "";
      if (p >= 1) el.dataset.faded = "";
      else delete el.dataset.faded;
    };
    const show = () => {
      if (p === 0) return;
      p = 0;
      paint(true);
    };
    const settle = () => {
      if (touching) return;
      if (locked()) return show();
      const y = at();
      // At the end of a page there is nothing left to read past it: the bar comes back, as Safari's does.
      if (y <= TOP || y >= maxY() - 2) return show();
      if (p <= 0 || p >= 1) return;
      p = dir > 0 && p > 0.3 ? 1 : 0;
      paint(true);
    };

    const onScroll = (e: Event) => {
      const b = pageBox(e.target);
      if (b === undefined) return;
      if (b !== box) {
        box = b;
        lastY = at();
        return;
      }
      const y = at();
      const dy = y - lastY;
      lastY = y;
      const now = performance.now();
      const gap = now - lastAt;
      lastAt = now;
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, SETTLE_MS);
      if (locked() || y <= TOP) {
        // For the owner's on-phone console (/controle): why the bar stayed, at most every 2 s.
        if (now - told > 2000 && y > TOP) {
          told = now;
          const c = html.classList;
          console.info("[tabbar] kept", { phone: phone.matches, maxY: maxY(), y, box: box?.className.slice(0, 40) ?? "page", kb: c.contains("kb-open"), overlay: c.contains("overlay-open"), chat: c.contains("chat-open"), guide: c.contains("guide-open") });
        }
        return show();
      }
      // A big jump out of nowhere is the page placing itself (a tab coming back to where it was).
      if (!touching && gap > 150 && Math.abs(dy) > 120) {
        console.info("[tabbar] jump ignored", { dy, gap: Math.round(gap) });
        return;
      }
      if (dy) dir = Math.sign(dy);
      const n = Math.min(1, Math.max(0, p + dy / FADE));
      if (n === p) return;
      p = n;
      paint(false);
    };
    // A tap, not a scroll: where the finger went down, when, and how far the page has moved since.
    let tap: { x: number; y: number; t: number; sy: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      touching = true;
      window.clearTimeout(timer);
      const f = e.touches[0];
      tap = e.touches.length === 1 && f ? { x: f.clientX, y: f.clientY, t: performance.now(), sy: top() } : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const f = e.touches[0];
      if (tap && f && Math.hypot(f.clientX - tap.x, f.clientY - tap.y) > 10) tap = null;
    };
    const onTouchEnd = (e: TouchEvent) => {
      // Gone, or on its way: a tap anywhere on the screen brings it all the way back. The tap still
      // does what it does on the page; it is not swallowed.
      if (e.type === "touchend" && tap && p > 0 && performance.now() - tap.t < 500 && Math.abs(top() - tap.sy) < 4) {
        tap = null;
        touching = false;
        return show();
      }
      tap = null;
      touching = false;
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, SETTLE_MS);
    };
    const onResize = () => {
      lastY = at();
      if (locked()) show();
    };
    const onFocus = () => show();

    // Classes on <html> say when the keyboard, a sheet, a chat or the tour opens.
    const classes = new MutationObserver(() => {
      if (p && locked()) show();
    });
    classes.observe(html, { attributes: true, attributeFilter: ["class"] });
    // A page that shrinks below a screen (a list emptied, a filter) must give the bar back.
    const size = new ResizeObserver(() => {
      if (p && locked()) show();
    });
    size.observe(document.body);

    // Captured on the document: scrolls of boxes inside the page do not bubble.
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });
    window.addEventListener("resize", onResize);
    phone.addEventListener("change", onResize);
    el.addEventListener("focusin", onFocus);
    return () => {
      window.clearTimeout(timer);
      classes.disconnect();
      size.disconnect();
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("resize", onResize);
      phone.removeEventListener("change", onResize);
      el.removeEventListener("focusin", onFocus);
      // A new screen: the bar fades back in, it does not blink.
      if (p) {
        p = 0;
        paint(true);
      }
    };
  }, [ref, key]);
}
