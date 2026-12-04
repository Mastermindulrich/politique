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

    const reveal = () => {
      measure();
      if (inset === 0) return;
      const field = document.activeElement;
      if (!editable(field) || field.closest(".chat-viewport")) return;
      const box = (field.closest("[data-kb-reveal]") as HTMLElement | null) ?? field;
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

      const b = box.getBoundingClientRect();
      const f = field.getBoundingClientRect();
      // Lift the whole box clear of the keyboard, but never so far that the field's first line goes
      // up under the bars at the top (a tall composer then shows the field, not its buttons).
      // A field in a sticky bar at the top is never under the keyboard and never moves.
      const delta = Math.min(b.bottom + GAP - visBottom, Math.max(0, f.top - visTop));
      if (delta < 2) return;

      if (scroller) scroller.scrollTop += delta;
      else if (!fixed) window.scrollBy(0, delta);
    };

    // The keyboard slides in over ~250 ms and Safari pans while it does: check again as it settles.
    let timers: number[] = [];
    const settle = () => {
      timers.forEach((id) => window.clearTimeout(id));
      reveal();
      timers = [60, 180, 340, 600].map((ms) => window.setTimeout(reveal, ms));
    };

    const onFocusIn = (e: FocusEvent) => {
      if (editable(e.target as Element)) settle();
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
      vv?.removeEventListener("resize", onViewport);
      window.removeEventListener("resize", onViewport);
      html.style.removeProperty("--kb-inset");
      html.style.removeProperty("--kb-top");
    };
  }, []);

  return null;
}
