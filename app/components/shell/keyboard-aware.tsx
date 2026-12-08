"use client";

import { useEffect } from "react";

/**
 * Keeps whatever you are typing in above the phone keyboard, everywhere on the site and in the apps.
 *
 * Inside the iPhone app the web view does not shrink for the keyboard (Keyboard resize "none", see
 * mobile/capacitor.config.ts) and does not scroll a field into view by itself either, so a reply box
 * that opens lower down the timeline stayed under the keyboard. Mobile Safari usually pans to the
 * field, but not always for one that appears and focuses itself after a tap.
 *
 * Two things, measured from the keyboard itself in the app and from window.visualViewport on the web
 * (whichever says the keyboard is taller wins, as in messages/[id]/chat-viewport.tsx):
 *  - `--kb-inset` (how much of the bottom of the screen the keyboard covers) and `--kb-top` (how far
 *    Safari has panned the visible area down) on <html>. Full-screen layers with `.kb-fit` (sheets,
 *    the phone compose screen) use them to end exactly at the top of the keyboard.
 *  - The focused field, or the box around it marked `data-kb-reveal` (a composer with its Publier
 *    button), is scrolled up until it sits just above the keyboard. In the page it is the page that
 *    scrolls; in a sheet, the sheet's own list. Never scrollIntoView: on iPhone it scrolls the whole
 *    page, fixed layers included (see the phone layout notes).
 * The conversation screen has its own, finer handling (ChatViewport) and is left alone.
 *
 * And the keyboard is easy to put away, as in any iPhone app: a vertical drag of the page (up or
 * down, towards the keyboard included) or a tap anywhere that is not a field or a control closes it.
 * Inside the iPhone app the keyboard itself can also be pulled down (MainViewController.swift).
 * Once the member moves the page, nothing scrolls it back to the field any more: the page never
 * fights the finger.
 */

type KeyboardInfo = { keyboardHeight?: number };
type KeyboardPlugin = {
  addListener: (
    event: string,
    cb: (info: KeyboardInfo) => void,
  ) => Promise<{ remove: () => void }> | { remove: () => void };
};

const TYPING = new Set(["text", "search", "email", "tel", "url", "password", "number", ""]);
function editable(t: Element | null): t is HTMLElement {
  if (!(t instanceof HTMLElement)) return false;
  if (t.tagName === "TEXTAREA" || t.isContentEditable) return true;
  return t instanceof HTMLInputElement && TYPING.has(t.type);
}

/** Taps on these keep the keyboard: another field, a button (Send, Next), a link, a menu. */
const KEEPS = "input, textarea, select, button, a, label, [contenteditable], [role=button], [role=option], [role=listbox], [role=menuitem], [data-kb-keep]";

/** Space kept between the field and the keyboard, and below the sticky bars at the top. */
const GAP = 12;
const TOP_BARS = 120;

export function KeyboardAware() {
  useEffect(() => {
    const html = document.documentElement;
    const vv = window.visualViewport;
    // What the keyboard itself says, inside the app.
    let native = 0;
    let inset = 0;
    let top = 0;
    // Extra space added under the page while the keyboard is up (see `lift`).
    let room = 0;
    const setRoom = (px: number) => {
      room = Math.max(0, Math.round(px));
      if (room > 0) html.style.setProperty("--kb-room", `${room}px`);
      else html.style.removeProperty("--kb-room");
    };

    const measure = () => {
      const full = window.innerHeight;
      const vvTop = vv ? vv.offsetTop : 0;
      const vvBottom = vv ? vv.offsetTop + vv.height : full;
      const fromViewport = Math.max(0, full - vvBottom);
      const next = Math.max(native, fromViewport);
      // A few pixels of difference are toolbars settling, not a keyboard.
      inset = next > 80 ? Math.round(next) : 0;
      top = inset > 0 ? Math.max(0, Math.round(vvTop)) : 0;
      html.style.setProperty("--kb-inset", `${inset}px`);
      html.style.setProperty("--kb-top", `${top}px`);
      if (inset === 0 && room > 0) setRoom(0);
    };

    // Scroll the page up by `delta`. A field near the very end of a page (the delete-account box at
    // the bottom of Settings, a form's last field) could not rise: the page simply ended, and in the
    // app the web view does not shrink for the keyboard, so there was nothing left to scroll. Make
    // the missing space under the page first (body::after, globals.css), then scroll.
    const lift = (delta: number) => {
      const doc = document.scrollingElement ?? html;
      const left = doc.scrollHeight - window.innerHeight - window.scrollY;
      if (delta > left) {
        setRoom(room + delta - left);
        void doc.scrollHeight; // lay the new space out before scrolling into it
      }
      window.scrollBy(0, delta);
    };

    // The nearest box between the field and the page that scrolls by itself, and whether the field
    // sits in a fixed layer (a sheet) where scrolling the page would do nothing.
    const context = (el: HTMLElement) => {
      let scroller: HTMLElement | null = null;
      for (let n = el.parentElement; n && n !== document.body && n !== html; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (!scroller && /(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1) scroller = n;
        if (s.position === "fixed") return { scroller, fixed: true };
      }
      return { scroller, fixed: false };
    };

    // The member has moved the page since the field took focus: leave the page where they put it.
    let handsOn = false;
    const reveal = () => {
      measure();
      if (inset === 0 || handsOn) return;
      const field = document.activeElement;
      if (!editable(field) || field.closest(".chat-viewport")) return;
      const { scroller, fixed } = context(field);

      // The visible strip of the screen, in page coordinates.
      let visTop = top;
      let visBottom = window.innerHeight - inset;
      if (scroller) {
        const r = scroller.getBoundingClientRect();
        visTop = Math.max(visTop, r.top);
        visBottom = Math.min(visBottom, r.bottom);
      } else {
        visTop += TOP_BARS;
      }

      // A short form comes up whole, with its buttons (Cancel / Delete under the delete-account
      // field); a long one would push the field to the top on every tap, so only the field rises.
      const form = field.closest("form");
      const fits = form && form.getBoundingClientRect().height <= visBottom - visTop - GAP;
      const box = (field.closest("[data-kb-reveal]") as HTMLElement | null) ?? (fits ? form : field);
      const b = box.getBoundingClientRect();
      const f = field.getBoundingClientRect();
      // Lift the whole box clear of the keyboard, but never so far that the field's first line goes
      // up under the bars at the top (a tall composer then shows the field, not its buttons).
      // A field in a sticky bar at the top is never under the keyboard and never moves.
      const delta = Math.min(b.bottom + GAP - visBottom, Math.max(0, f.top - visTop));
      if (delta < 2) return;

      if (scroller) {
        const before = scroller.scrollTop;
        scroller.scrollTop += delta;
        // A list that is itself partly under the keyboard, inside the page: the page makes up the rest.
        const rest = delta - (scroller.scrollTop - before);
        if (!fixed && rest > 1 && scroller.getBoundingClientRect().bottom > window.innerHeight - inset) lift(rest);
      } else if (!fixed) lift(delta);
    };

    // The keyboard slides in over ~250 ms and Safari pans while it does: check again as it settles.
    let timers: number[] = [];
    const settle = () => {
      timers.forEach((id) => window.clearTimeout(id));
      reveal();
      timers = [60, 180, 340, 600].map((ms) => window.setTimeout(reveal, ms));
    };

    const onFocusIn = (e: FocusEvent) => {
      if (!editable(e.target as Element)) return;
      handsOn = false;
      settle();
    };

    // Putting the keyboard away. Only with a keyboard up and a field focused, never in a conversation
    // (ChatViewport has its own rules), and never for a touch that starts in the field itself (moving
    // the caret, selecting text, scrolling a long comment).
    let touch: { x: number; y: number; target: Element; moved: boolean } | null = null;
    const typing = () => {
      const f = document.activeElement;
      return editable(f) && !f.closest(".chat-viewport") && (inset > 0 || html.classList.contains("kb-open")) ? f : null;
    };
    const drop = () => {
      const f = typing();
      if (f) f.blur();
    };
    const onTouchStart = (e: TouchEvent) => {
      const f = typing();
      const t = e.touches[0];
      const target = e.target instanceof Element ? e.target : null;
      touch = f && t && target && e.touches.length === 1 && !f.contains(target) && !target.closest(".chat-viewport") ? { x: t.clientX, y: t.clientY, target, moved: false } : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!touch || !t || touch.moved) return;
      const dx = t.clientX - touch.x;
      const dy = t.clientY - touch.y;
      if (Math.hypot(dx, dy) < 10) return;
      touch.moved = true;
      handsOn = true;
      // Up or down, the page is being read, not typed into. A sideways swipe (tabs) is left alone.
      if (Math.abs(dy) > Math.abs(dx)) drop();
    };
    const onTouchEnd = () => {
      const t = touch;
      touch = null;
      if (!t || t.moved) return;
      if (t.target.closest(KEEPS)) return;
      drop();
    };
    // A box that grows as you type (a long comment) must keep growing upwards, not under the keyboard.
    const onInput = (e: Event) => {
      if (e.target === document.activeElement) window.requestAnimationFrame(reveal);
    };
    const onViewport = () => {
      measure();
      if (inset > 0) settle();
    };

    measure();
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("input", onInput);
    document.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
    document.addEventListener("touchmove", onTouchMove, { passive: true, capture: true });
    document.addEventListener("touchend", onTouchEnd, { passive: true, capture: true });
    vv?.addEventListener("resize", onViewport);
    window.addEventListener("resize", onViewport);

    // Inside the app: the keyboard announces its height before it is on screen, so the box rises with it.
    const stops: Array<{ remove: () => void }> = [];
    let dropped = false;
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      void import("@capacitor/core")
        .then(async ({ registerPlugin }) => {
          const keyboard = registerPlugin<KeyboardPlugin>("Keyboard");
          const on = async (event: string, value: (i: KeyboardInfo) => number) => {
            const handle = await keyboard.addListener(event, (info) => {
              native = value(info);
              if (native > 0) settle();
              else measure();
            });
            if (dropped) handle.remove();
            else stops.push(handle);
          };
          await on("keyboardWillShow", (i) => i.keyboardHeight ?? 0);
          await on("keyboardDidShow", (i) => i.keyboardHeight ?? 0);
          await on("keyboardWillHide", () => 0);
          await on("keyboardDidHide", () => 0);
        })
        .catch(() => {});
    }

    return () => {
      dropped = true;
      stops.forEach((s) => s.remove());
      timers.forEach((id) => window.clearTimeout(id));
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("input", onInput);
      document.removeEventListener("touchstart", onTouchStart, { capture: true });
      document.removeEventListener("touchmove", onTouchMove, { capture: true });
      document.removeEventListener("touchend", onTouchEnd, { capture: true });
      vv?.removeEventListener("resize", onViewport);
      window.removeEventListener("resize", onViewport);
      html.style.removeProperty("--kb-inset");
      html.style.removeProperty("--kb-top");
      html.style.removeProperty("--kb-room");
    };
  }, []);

  return null;
}
