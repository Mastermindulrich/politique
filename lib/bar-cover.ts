"use client";

/**
 * One rule for when the phone tab bar is on screen, read by everything that draws it: the page's own
 * bar (html.bar-covered, globals.css), its fade on scroll (scroll-fade.ts) and Apple's glass bar in
 * the iPhone app (native-tab-bar.ts).
 *
 * Why it exists (Ulrich, 2026-12-15, the bar over a call): the page's bar used to disappear under a
 * call, a sheet or a conversation only because those layers were painted on top of it. Apple's glass
 * bar is drawn by iOS above the whole page, so no layer of the page can cover it; it has to be told
 * to go. It used to guess, by asking what the page showed at the bar's spot, and the guess missed the
 * call screen. Now nothing is guessed: a layer that covers the screen says so, and the bar is hidden
 * for as long as such a layer is on screen.
 *
 * A layer says so by being any of these (most already were, nothing else to do):
 *  - a modal dialog: [aria-modal="true"] (sheets, the call screen when full screen, the photo viewer,
 *    the tour, the what's-new stories, app prompts...)
 *  - [data-covers-bar]: full-screen layers that are not dialogs (a live, going live)
 *  - the open conversation (.chat-viewport) and the tour's spotlight (.gx-hole)
 *  - the keyboard (html.kb-open, while a field really has focus)
 * A layer only counts while it is really on screen, and copies of screens kept for the swipe
 * animations (.edge-layer, .tab-shots) never count, so nothing left behind can hide the bar for good.
 */
const COVERS = '[aria-modal="true"], [data-covers-bar], .chat-viewport, .gx-hole';
const COPIES = ".edge-layer, .tab-shots, [inert]";
export const BAR_COVERED = "bar-covered";

function onScreen(el: Element) {
  if (el.closest(COPIES)) return false;
  if (el.getAttribute("data-covers-bar") === "false") return false;
  if (el.getClientRects().length === 0) return false;
  const s = getComputedStyle(el);
  return s.visibility !== "hidden" && s.display !== "none";
}

/** Whether something covers the screen where the tab bar sits, right now. */
export function barCovered(): boolean {
  if (typeof document === "undefined") return false;
  const html = document.documentElement;
  const f = document.activeElement;
  if (html.classList.contains("kb-open") && f && f !== document.body) return true;
  for (const el of document.querySelectorAll(COVERS)) if (onScreen(el)) return true;
  return false;
}

type Listener = (covered: boolean) => void;
const listeners = new Set<Listener>();
let covered = false;
let mo: MutationObserver | null = null;
let frame = 0;

function recheck() {
  frame = 0;
  const now = barCovered();
  document.documentElement.classList.toggle(BAR_COVERED, now);
  if (now === covered) return;
  covered = now;
  for (const fn of listeners) fn(now);
}

function soon() {
  // At once when a layer arrives (the bar must not stay over it for a frame), and again next frame,
  // when the layer's styles have settled.
  recheck();
  if (!frame) frame = requestAnimationFrame(recheck);
}

/**
 * Calls `fn` with the current answer, then whenever it changes. One watcher is shared by all callers,
 * and keeps html.bar-covered up to date while anyone listens (the tab bar always does).
 */
export function watchBarCover(fn: Listener): () => void {
  listeners.add(fn);
  if (!mo) {
    mo = new MutationObserver(soon);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    mo.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-modal", "data-covers-bar", "hidden", "inert"],
    });
    document.addEventListener("focusin", soon);
    document.addEventListener("focusout", soon);
    covered = barCovered();
    document.documentElement.classList.toggle(BAR_COVERED, covered);
  }
  fn(covered);
  return () => {
    listeners.delete(fn);
    if (listeners.size || !mo) return;
    mo.disconnect();
    mo = null;
    document.removeEventListener("focusin", soon);
    document.removeEventListener("focusout", soon);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    document.documentElement.classList.remove(BAR_COVERED);
  };
}
