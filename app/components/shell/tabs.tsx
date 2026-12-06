"use client";

import { settle } from "@/lib/html-settle";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { haptic } from "@/lib/haptics";
import { afterActions, warmRoute, whenAnswered } from "@/lib/nav-settle";

type Item = { href: string; label: string; on: boolean; phoneOnly?: boolean };
type Side = "left" | "right";
type Timing = { ms: number; ease: string };

/**
 * What a tap or a swipe has started and the next screen has to finish: which side the new content
 * comes from, the stand-in that may already be in its place, the content that was sent away, and
 * the moment the slide under way will be over. `paged` says the tab is opened by the slide's end
 * rather than by the link that was tapped. One at a time for the whole page.
 */
type Handoff = { from: Side; ghost: HTMLElement | null; until: number; panels: HTMLElement[]; main: HTMLElement | null; stop: (() => void) | null; to: string; y: number; paged: boolean };
let handoff: Handoff | null = null;

/**
 * Where the page was scrolled to when a pager's tab was left, for a list on that tab that keeps
 * its own place (app/components/feed.tsx). By the time the list hears it is leaving, the pager has
 * already moved the page to the next tab's place, and the page can no longer tell.
 */
export const leaving: { y: number | null } = { y: null };

/** A slide nobody's finger is driving (a tap on a tab). */
const SLIDE: Timing = { ms: 280, ease: "cubic-bezier(0.22, 0.8, 0.3, 1)" };
/** The strip of background between two pages while they slide, as between two sheets of paper. */
const GAP = 16;
const useIso = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Someone who has asked their phone for less motion: things change place without travelling. */
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * How the content finishes its way once the finger lets go: it leaves at the finger's own speed,
 * then slows to a stop, so the hand-over from the finger to the animation cannot be seen. `left`
 * is the distance still to cover, `v` the finger's speed toward it in px per ms (0 if it was still
 * or going the other way).
 */
function glide(left: number, v: number): Timing {
  if (calm()) return { ms: 0, ease: "linear" };
  const speed = Math.max(v, 0);
  const ms = Math.round(Math.min(Math.max((left / Math.max(speed, 0.5)) * 2.4, 180), 340));
  // The slope of the curve at its start is the starting speed, counted in average speeds.
  const k = Math.min(Math.max((speed * ms) / Math.max(left, 1), 0.3), 3.4);
  return { ms, ease: `cubic-bezier(0.25, ${(0.25 * k).toFixed(3)}, 0.2, 1)` };
}
const moveIn = (t: Timing) => `transform ${t.ms}ms ${t.ease}`;

/** Past the last tab the content still gives under the finger, less and less, like a rubber band. */
const rubber = (dx: number, width: number) => Math.sign(dx) * (1 - 1 / ((Math.abs(dx) * 0.4) / width + 1)) * width;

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

/* ------------------------------------------------------------------ *
 * Pictures of the tabs beside the one on screen
 * ------------------------------------------------------------------ */

/**
 * What a tab looks like, kept so that it can slide in under the finger beside the tab that is
 * leaving, the way two pages sit side by side: either the tab as it was when it was last left (cut
 * to what was on screen), or its first screen as the server draws it, fetched ahead for a tab not
 * opened yet. It is a picture, not the page: nothing in it can be pressed, and the real page takes
 * its place as soon as it is there. `place` is where each tab was scrolled to when it was left.
 */
type Shot = { box: HTMLElement; at: number; width: number };
const shots = new Map<string, Shot>();
const place = new Map<string, number>();
const SHOT_FOR = 15 * 60_000;

const freshShot = (href: string, width: number) => {
  const s = shots.get(href);
  return s && Date.now() - s.at < SHOT_FOR && Math.abs(s.width - width) < 1 ? s : undefined;
};

/** Where the pictures wait, laid out at the page's width but never painted. */
function shelf(): HTMLElement {
  let el = document.querySelector<HTMLElement>("body > .tab-shots");
  if (!el) {
    el = document.createElement("div");
    el.className = "tab-shots";
    el.setAttribute("aria-hidden", "true");
    document.body.appendChild(el);
  }
  return el;
}

function keep(href: string, box: HTMLElement, width: number) {
  box.className = "tab-shot";
  box.style.width = `${width}px`;
  box.setAttribute("inert", "");
  box.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
  box.querySelectorAll("iframe, video, audio, script, template, link, style").forEach((e) => e.remove());
  shots.get(href)?.box.remove();
  shots.delete(href);
  shots.set(href, { box, at: Date.now(), width });
  // A handful of tabs at most: the oldest goes first.
  if (shots.size > 6) {
    const oldest = shots.keys().next().value as string;
    shots.get(oldest)?.box.remove();
    shots.delete(oldest);
  }
  shelf().appendChild(box);
}

/**
 * A copy of `node` holding only what shows between two heights of the screen. What is above keeps
 * its place as an empty box of the same size, so that everything kept sits exactly where it sat.
 */
function copyBetween(node: HTMLElement, from: number, to: number): HTMLElement {
  const copy = node.cloneNode(false) as HTMLElement;
  for (const child of Array.from(node.childNodes)) {
    if (!(child instanceof HTMLElement)) {
      copy.appendChild(child.cloneNode(true));
      continue;
    }
    const r = child.getBoundingClientRect();
    const out = (r.width > 0 || r.height > 0) && (r.bottom < from || r.top > to);
    if (out) {
      const hollow = child.cloneNode(false) as HTMLElement;
      hollow.style.cssText += `;box-sizing:border-box;width:${r.width}px;height:${r.height}px;min-height:0;flex:none;visibility:hidden`;
      copy.appendChild(hollow);
      // Below the screen nothing more is needed.
      if (r.top > to) break;
      continue;
    }
    // Only something taller than the screen is worth cutting into; the rest is copied whole.
    copy.appendChild(r.height > to - from && child.childElementCount ? copyBetween(child, from, to) : child.cloneNode(true));
  }
  return copy;
}

/** Keeps the tab on screen as it is now, with where it is scrolled to. Called as it is left. */
function remember(strip: HTMLElement, href: string) {
  try {
    const main = strip.closest("main");
    const panels = panelsAfter(strip);
    const first = panels.find((el) => el.getClientRects().length > 0);
    if (!main || !first) return;
    const top = Math.max(hostOf(strip, main).getBoundingClientRect().bottom, 0);
    const box = document.createElement("div");
    for (const el of panels) {
      const copy = copyBetween(el, top, window.innerHeight);
      clearPanel(copy);
      box.appendChild(copy);
    }
    // Scrolled down, the page's content starts above the strip: the picture does the same.
    box.style.marginTop = `${first.getBoundingClientRect().top - top}px`;
    place.set(href, window.scrollY);
    keep(href, box, main.getBoundingClientRect().width);
  } catch {}
}

/** Removes from a picture what lies below the first screen: it would never be seen. */
function trim(node: Element, limit: number) {
  let cut = false;
  for (const child of Array.from(node.children)) {
    if (cut) {
      child.remove();
      continue;
    }
    const r = child.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    if (r.top > limit) {
      cut = true;
      child.remove();
    } else if (r.bottom > limit && r.height > window.innerHeight && child.childElementCount) trim(child, limit);
  }
}

/** Fetches a tab that has not been opened and keeps its first screen as a picture. */
async function peek(strip: HTMLElement, href: string, signal: AbortSignal) {
  const main = strip.closest("main");
  if (!main) return;
  const res = await fetch(href, { credentials: "same-origin", headers: { accept: "text/html" }, signal });
  if (!res.ok || res.redirected || !(res.headers.get("content-type") ?? "").includes("text/html")) return;
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  settle(doc);
  const want = new URL(href, window.location.href);
  let there: HTMLElement | null = null;
  for (const a of Array.from(doc.querySelectorAll("main nav a[aria-current='page']"))) {
    const at = new URL(a.getAttribute("href") ?? "", window.location.href);
    if (at.pathname === want.pathname && at.search === want.search) there = a.closest("nav");
  }
  if (!there || signal.aborted || !strip.isConnected) return;
  const box = document.createElement("div");
  for (const el of panelsAfter(there)) box.appendChild(document.importNode(el, true));
  if (!box.childElementCount) return;
  // Its pictures load now, while it waits, not when it comes on screen.
  box.querySelectorAll("img").forEach((img, i) => i < 16 && img.setAttribute("loading", "eager"));
  keep(href, box, main.getBoundingClientRect().width);
  trim(box, box.getBoundingClientRect().top + window.innerHeight);
}

/**
 * The stand-in for a screen that is not there yet, in a window fixed under the strip: the tab's
 * picture when there is one, a few grey rows in the shape of a list otherwise. It slides in beside
 * the content that is leaving, so a swipe never opens onto an empty page. The outer box stays put
 * and clips; what is inside it is what moves.
 */
function makeGhost(strip: HTMLElement, href?: string): HTMLElement | null {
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
  const rows = document.createElement("div");
  g.appendChild(rows);
  const shot = href ? freshShot(href, box.width) : undefined;
  if (shot) {
    rows.appendChild(shot.box);
    g.dataset.real = "1";
  } else {
    const row = (third: boolean) =>
      `<div class="flex gap-3 border-b border-line px-4 py-4"><div class="skeleton h-10 w-10 flex-none !rounded-full"></div><div class="min-w-0 flex-1"><div class="skeleton h-3.5 w-40"></div><div class="skeleton mt-3 h-3.5 w-full"></div><div class="skeleton mt-2 h-3.5 w-[82%]"></div>${third ? '<div class="skeleton mt-2 h-3.5 w-[55%]"></div>' : ""}<div class="mt-4 flex max-w-xs justify-between"><div class="skeleton h-4 w-9"></div><div class="skeleton h-4 w-9"></div><div class="skeleton h-4 w-9"></div><div class="skeleton h-4 w-9"></div></div></div></div>`;
    rows.innerHTML = [true, false, true, false, true, false, true].map(row).join("");
  }
  document.body.appendChild(g);
  return g;
}
const rowsOf = (ghost: HTMLElement) => ghost.firstElementChild as HTMLElement;
const isReal = (ghost: HTMLElement | null) => ghost?.dataset.real === "1";

function clearPanel(el: HTMLElement) {
  el.style.transition = "";
  el.style.transform = "";
  el.style.opacity = "";
  el.style.willChange = "";
  el.style.visibility = "";
  el.classList.remove("tab-in-left", "tab-in-right", "tab-in-fade");
}

/** Takes a stand-in away: at once, or fading over the content that has come to take its place. */
function dropGhost(ghost: HTMLElement | null, fade = 0) {
  if (!ghost) return;
  // A picture that was not used goes back to wait for the next swipe.
  const put = () => {
    const box = rowsOf(ghost)?.firstElementChild;
    if (isReal(ghost) && box instanceof HTMLElement && Array.from(shots.values()).some((s) => s.box === box)) shelf().appendChild(box);
    ghost.remove();
  };
  if (!fade) return put();
  ghost.style.transition = `opacity ${fade}ms ease`;
  ghost.style.opacity = "0";
  window.setTimeout(put, fade + 20);
}

/**
 * Resolves once the screen in these panels is on the glass: the photos in view have loaded and
 * been decoded, and a frame has been drawn with them. Never waits more than a third of a second.
 */
function painted(panels: HTMLElement[]): Promise<void> {
  const vh = window.innerHeight;
  const imgs = panels.flatMap((p) => Array.from(p.querySelectorAll("img"))).filter((img) => {
    const r = img.getBoundingClientRect();
    return r.bottom > 0 && r.top < vh && r.width > 0;
  }).slice(0, 24);
  const ready = Promise.all(
    imgs.map((img) => {
      img.loading = "eager";
      const loaded = img.complete ? Promise.resolve() : new Promise<void>((ok) => {
        img.addEventListener("load", () => ok(), { once: true });
        img.addEventListener("error", () => ok(), { once: true });
      });
      return loaded.then(() => img.decode?.().catch(() => {}));
    }),
  );
  const cap = new Promise<void>((ok) => window.setTimeout(ok, 320));
  return Promise.race([ready, cap]).then(
    () => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))),
  );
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
 *   screen is not there within a moment, the old one slides away and a stand-in slides in.
 * - Swipe the content sideways: it stays under the finger, point for point, the next tab coming in
 *   beside it and the green bar travelling between the two labels by the same fraction. Let go
 *   past a third of the width, or flick, and the next tab opens; otherwise everything goes back.
 *   Either way the content carries on from the finger's own speed.
 * The next tab is asked from the server the moment the finger shows where it is going.
 *
 * `pager` is for a strip whose tabs are whole pages side by side (the home feeds). Each tab then
 * keeps its own place: coming back to one puts it where it was left, and what slides in under the
 * finger is the tab itself (see `shots`) rather than grey rows. With `preview`, the tabs beside
 * the one on screen are also fetched ahead, once the page is at rest, so even a tab that has
 * never been opened slides in with its real content.
 *
 * `look="pills"` draws the same strip as a row of filter pills (cities on Explorer, institutions on
 * the directory, kinds of offer on the jobs board): no green bar, the pill lights up instead, and
 * the content swipes from one filter to the next the same way.
 */
export function Tabs({ label, items, className = "", pager = false, preview = true, look = "line", dense = false }: { label: string; items: Item[]; className?: string; pager?: boolean; preview?: boolean; look?: "line" | "pills"; dense?: boolean }) {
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
  // A pager decides itself where each tab is scrolled to; elsewhere the router does as usual.
  const how = pager ? { scroll: false } : undefined;

  /**
   * Where label i is along the strip, and how wide. Measured on screen, not with offsetLeft: a tab
   * being pressed is scaled, which makes it the reference offsetLeft counts from, and the bar then
   * went to the wrong place for as long as the next screen took to arrive.
   */
  const markOf = (i: number) => {
    const a = labels.current[i];
    // A strip of pills has no green bar: its labels are measured from the strip itself.
    const row = ink.current?.parentElement ?? nav.current;
    if (!a || !row) return { x: 0, w: 0 };
    const r = a.getBoundingClientRect();
    return { x: r.left - row.getBoundingClientRect().left, w: r.width };
  };

  /** Puts the green bar under label i. */
  const inkAt = (i: number) => {
    const el = ink.current;
    if (!el) return;
    const at = markOf(i);
    if (!at.w) {
      el.style.opacity = "0";
      return;
    }
    // The first time, the bar is simply there: it must not slide in from the corner of the page.
    const first = el.style.opacity !== "1";
    if (first) el.classList.add("is-placing");
    el.style.opacity = "1";
    el.style.width = `${at.w}px`;
    el.style.transform = `translate3d(${at.x}px,0,0)`;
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

  /**
   * The tab now shown is kept in sight along the strip: swiped to a label that was off the edge,
   * the strip follows it, as X's does. scrollTo on the strip itself, never scrollIntoView, which
   * moves the whole page on iPhone.
   */
  useEffect(() => {
    const strip = nav.current;
    const a = labels.current[shown];
    if (!strip || !a || strip.scrollWidth <= strip.clientWidth + 2) return;
    const s = strip.getBoundingClientRect();
    const r = (look === "pills" ? (a.parentElement ?? a) : a).getBoundingClientRect();
    const pad = 16;
    let left: number | null = null;
    if (r.left < s.left + pad) left = strip.scrollLeft + r.left - s.left - pad;
    else if (r.right > s.right - pad) left = strip.scrollLeft + r.right - s.right + pad;
    if (left !== null) strip.scrollTo({ left: Math.max(left, 0), behavior: calm() || !ready ? "auto" : "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, ready]);

  /**
   * The old screen leaves by one side while the next one's stand-in comes in by the other. `fade`
   * is for a slide the next screen may cut short by arriving (a tap outside a pager): the old one
   * then thins out as it goes, so that it is not seen to vanish half-way.
   */
  const slideAway = (h: Handoff, strip: HTMLElement, timing: Timing = SLIDE, fade = false) => {
    const main = strip.closest("main") as HTMLElement | null;
    const far = (main?.getBoundingClientRect().width ?? window.innerWidth) + GAP;
    const out = h.from === "right" ? -far : far;
    h.main = main;
    clip(main, true);
    if (!h.panels.length) h.panels = panelsAfter(strip);
    if (!h.ghost) {
      h.ghost = makeGhost(strip, pager ? h.to : undefined);
      if (h.ghost) {
        rowsOf(h.ghost).style.transform = `translate3d(${-out}px,0,0)`;
        void h.ghost.offsetWidth;
      }
    }
    for (const el of h.panels) {
      el.style.transition = fade ? `${moveIn(timing)}, opacity ${timing.ms}ms ease` : moveIn(timing);
      el.style.transform = `translate3d(${out}px,0,0)`;
      if (fade) el.style.opacity = "0";
    }
    if (h.ghost) {
      const rows = rowsOf(h.ghost);
      rows.style.transition = moveIn(timing);
      rows.style.transform = "translate3d(0,0,0)";
    }
    h.until = performance.now() + timing.ms;
    // If the next screen never arrives (no network), give the old one back.
    window.setTimeout(() => giveBack(h), 9000);
  };

  /** Puts back the screen that was sent away: the next one never came, or the tap was taken back. */
  const giveBack = (h: Handoff) => {
    if (handoff !== h) return;
    handoff = null;
    h.stop?.();
    h.panels.forEach((el) => el.isConnected && clearPanel(el));
    dropGhost(h.ghost, 200);
    clip(h.main, false);
    setPending(null);
  };

  /** Asks the router for the tab a hand-over is heading for, from the answer fetched ahead. */
  const open = (h: Handoff) => {
    if (handoff !== h) return;
    warmRoute(router, h.to);
    router.replace(h.to, how);
  };

  /**
   * Makes sure a tab change that has all it needs does land: React can lose the wake-up that says
   * the next screen has arrived (lib/nav-settle.ts). The tab is asked for again right after its
   * answer has come in, which costs no request because the answer is in the router's memory.
   */
  const watch = (h: Handoff, href: string) => {
    h.stop?.();
    h.to = href;
    const stop = whenAnswered(href, () => {
      // Never before the slide is over (see openAfterSlide).
      if (handoff === h && performance.now() >= h.until - 1) afterActions(() => open(h));
    });
    h.stop = () => {
      h.stop = null;
      stop();
    };
  };

  /**
   * Opens the tab a slide is heading for, once that slide is over. The page that is leaving is on
   * screen until then, beside the one coming in; asked for earlier, the next page could arrive
   * half-way and take the leaving one off the screen in mid-slide. Nothing is lost by waiting: the
   * tab was asked from the server when the finger first moved (see warm), and that answer is used.
   */
  const openAfterSlide = (h: Handoff) => {
    window.setTimeout(() => afterActions(() => open(h)), Math.max(h.until - performance.now(), 0));
  };

  // The next screen is here: forget the tap, and bring its content in. Before the screen is
  // painted, so that the new content is never seen out of place under a slide still under way.
  useIso(() => {
    setPending(null);
    const h = handoff;
    const strip = nav.current;
    if (!h || !strip) return;
    handoff = null;
    h.stop?.();
    const here = itemsRef.current.find((x) => x.on)?.href;
    const real = isReal(h.ghost);
    const fresh = panelsAfter(strip);
    if (pager && here) {
      leaving.y = h.y;
      // The tab opens where it was left, or at its top. Its picture is of that very place.
      const y = place.get(here) ?? 0;
      window.scrollTo(0, y);
      // The page turned out shorter than it was (its list starts afresh): from the top, then.
      if (Math.abs(window.scrollY - y) > 2) window.scrollTo(0, 0);
      place.delete(here);
      // Its picture has served; one that was not used (out of date) leaves its shelf as well.
      const shot = shots.get(here);
      if (shot && (!h.ghost || shot.box.parentElement !== rowsOf(h.ghost))) shot.box.remove();
      shots.delete(here);
    }
    const wait = h.until - performance.now();
    // Arrived before the slide is over: it waits behind its stand-in.
    if (wait > 0) for (const el of fresh) if (!h.panels.includes(el)) el.style.visibility = "hidden";
    let landed = false;
    const land = () => {
      if (landed) return;
      landed = true;
      h.panels.forEach((el) => el.isConnected && clearPanel(el));
      for (const el of fresh) {
        if (!el.isConnected) continue;
        clearPanel(el);
        // Under its own picture the content is simply there. Under grey rows it fades in. With
        // nothing standing in for it, it is the content itself that slides in from its tab's side.
        if (real) continue;
        void el.offsetWidth;
        const cls = h.ghost ? "tab-in-fade" : h.from === "right" ? "tab-in-right" : "tab-in-left";
        el.classList.add(cls);
        el.addEventListener("animationend", () => el.classList.remove(cls), { once: true });
      }
      const main = h.main ?? (strip.closest("main") as HTMLElement | null);
      if (real) {
        // The picture is the very screen that is now under it. Fading one into the other showed
        // both at half strength for a few frames, which reads as a blink (the text thickens, the
        // photos ghost). So the picture stays until the screen under it is painted, photos
        // included, and then simply goes: two identical images swapped are not seen.
        // The screen stays hidden meanwhile: the picture has no ground of its own, and the same
        // text drawn twice, one copy over the other, looks bold for as long as both are there.
        for (const el of fresh) if (el.isConnected) el.style.visibility = "hidden";
        void painted(fresh).then(() => {
          for (const el of fresh) if (el.isConnected) el.style.visibility = "";
          dropGhost(h.ghost);
          clip(main, false);
        });
        return;
      }
      dropGhost(h.ghost, 200);
      if (h.ghost) clip(main, false);
      else {
        clip(main, true);
        window.setTimeout(() => clip(main, false), 380);
      }
    };
    if (wait <= 0) return land();
    const id = window.setTimeout(land, wait);
    return () => {
      window.clearTimeout(id);
      land();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  useEffect(() => {
    leaving.y = null;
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
    if (it && !it.on) warmRoute(router, it.href);
  };

  // Once the page is at rest, the tabs on either side are fetched as pictures (see peek).
  useEffect(() => {
    const strip = nav.current;
    if (!pager || !preview || !strip || current < 0 || !window.matchMedia("(pointer: coarse)").matches) return;
    const stop = new AbortController();
    const id = window.setTimeout(async () => {
      const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
      const main = strip.closest("main");
      if (saver || document.hidden || !main) return;
      const order = itemsRef.current.map((_, i) => i).filter((i) => (labels.current[i]?.offsetWidth ?? 0) > 0);
      const at = order.indexOf(current);
      for (const i of [order[at + 1], order[at - 1]]) {
        const href = i === undefined ? null : itemsRef.current[i]?.href;
        // A tab left part of the way down has a picture of that place, and keeps it.
        if (!href || place.get(href) || freshShot(href, main.getBoundingClientRect().width)) continue;
        try {
          await peek(strip, href, stop.signal);
        } catch {
          return;
        }
      }
    }, 900);
    return () => {
      window.clearTimeout(id);
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, pager, preview]);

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
      ghostFor: number;
      width: number;
      marks: { x: number; w: number }[];
      trail: { t: number; x: number }[];
      warmed: number;
    };
    let s: Swipe | null = null;

    const neighbour = (sw: Swipe, dx: number) => (dx === 0 ? undefined : sw.order[sw.at + (dx < 0 ? 1 : -1)]);
    /** Where the content is for a finger that has travelled dx: under it, or held back past the last tab. */
    const reach = (sw: Swipe) => (neighbour(sw, sw.dx) === undefined ? rubber(sw.dx, sw.width) : sw.dx);

    /**
     * Puts everything where the finger is. Called from the touch itself, not on the next frame: the
     * phone delivers one movement per frame already, and waiting for a frame of our own on top of
     * that is what makes content trail behind a finger. Nothing here measures the page.
     */
    const paint = (sw: Swipe) => {
      const next = neighbour(sw, sw.dx);
      const moved = reach(sw);
      const to = `translate3d(${moved}px,0,0)`;
      for (const el of sw.panels) el.style.transform = to;
      if (sw.ghost && sw.ghostFor !== next) {
        dropGhost(sw.ghost);
        sw.ghost = null;
      }
      const el = ink.current;
      const a = sw.marks[current];
      const b = next === undefined ? a : (sw.marks[next] ?? a);
      if (next !== undefined) {
        if (!sw.ghost) {
          sw.ghost = makeGhost(strip, pager ? itemsRef.current[next]?.href : undefined);
          sw.ghostFor = next;
        }
        if (sw.ghost) rowsOf(sw.ghost).style.transform = `translate3d(${moved + (moved < 0 ? 1 : -1) * (sw.width + GAP)}px,0,0)`;
        if (sw.warmed !== next) {
          sw.warmed = next;
          warm(next);
        }
      }
      if (el && a && b) {
        // The bar is between the two labels by the fraction of the way the page has travelled.
        const t = next === undefined ? 0 : Math.min(Math.abs(moved) / (sw.width + GAP), 1);
        el.style.width = `${a.w + (b.w - a.w) * t}px`;
        el.style.transform = `translate3d(${a.x + (b.x - a.x) * t}px,0,0)`;
      }
    };

    const onStart = (e: TouchEvent) => {
      s = null;
      if (e.touches.length !== 1 || current < 0 || handoff) return;
      const p = e.touches[0];
      // The screen's edges belong to the system (back gesture), and the strip scrolls by itself.
      if (p.clientX < 24 || p.clientX > window.innerWidth - 24) return;
      if (strip.contains(e.target as Node) || ownsSideways(e.target)) return;
      // Only the content below the strip turns: what sits above it (a form, a page's intro) stays.
      if (p.clientY < hostOf(strip, main).getBoundingClientRect().bottom - 1) return;
      const marks = itemsRef.current.map((_, i) => markOf(i));
      const order = marks.map((_, i) => i).filter((i) => marks[i].w > 0);
      const at = order.indexOf(current);
      if (at < 0 || order.length < 2) return;
      s = { x: p.clientX, y: p.clientY, lock: null, dx: 0, panels: [], order, at, ghost: null, ghostFor: -1, width: main.getBoundingClientRect().width || window.innerWidth, marks, trail: [], warmed: -1 };
    };
    const onMove = (e: TouchEvent) => {
      if (!s || s.lock === "y") return;
      const p = e.touches[0];
      const dx = p.clientX - s.x;
      const dy = p.clientY - s.y;
      if (!s.lock) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // More sideways than up or down, or it is a scroll and none of our business.
        if (Math.abs(dx) < Math.abs(dy) * 1.15 || !e.cancelable) {
          s.lock = "y";
          return;
        }
        s.lock = "x";
        // Counted from here, so the content does not jump by the few points already travelled.
        s.x = p.clientX;
        s.panels = panelsAfter(strip);
        for (const el of s.panels) {
          el.style.transition = "none";
          el.style.willChange = "transform";
        }
        if (ink.current) {
          ink.current.style.transition = "";
          ink.current.classList.add("is-dragging");
        }
        clip(main, true);
      }
      if (e.cancelable) e.preventDefault();
      // Ours from here on: the page's pull-to-refresh does not get to read it as a pull.
      e.stopPropagation();
      s.dx = p.clientX - s.x;
      s.trail.push({ t: e.timeStamp, x: p.clientX });
      if (s.trail.length > 8) s.trail.shift();
      paint(s);
    };
    const onEnd = (e: TouchEvent) => {
      const sw = s;
      s = null;
      if (!sw || sw.lock !== "x") return;
      // Speed over the finger's last tenth of a second: a long drag that ends in a pause is not a flick.
      const last = sw.trail[sw.trail.length - 1];
      const from = last ? (sw.trail.find((p) => last.t - p.t <= 100) ?? last) : null;
      const v = last && from && last.t > from.t && e.timeStamp - last.t < 90 ? (last.x - from.x) / (last.t - from.t) : 0;
      const next = neighbour(sw, sw.dx);
      const moved = reach(sw);
      const along = Math.sign(v) === Math.sign(sw.dx);
      const flung = Math.abs(v) > 0.35 && along && Math.abs(sw.dx) > 16;
      const takenBack = Math.abs(v) > 0.35 && !along;
      const go = e.type !== "touchcancel" && next !== undefined && !takenBack && (Math.abs(sw.dx) > sw.width * 0.33 || flung);
      const el = ink.current;
      if (!go) {
        const timing = glide(Math.abs(moved), along ? 0 : Math.abs(v));
        for (const p of sw.panels) {
          p.style.transition = moveIn(timing);
          p.style.transform = "";
        }
        if (sw.ghost) {
          const rows = rowsOf(sw.ghost);
          rows.style.transition = moveIn(timing);
          rows.style.transform = `translate3d(${(moved < 0 ? 1 : -1) * (sw.width + GAP)}px,0,0)`;
        }
        if (el) {
          el.classList.remove("is-dragging");
          el.style.transition = `transform ${timing.ms}ms ${timing.ease}, width ${timing.ms}ms ${timing.ease}`;
        }
        inkAt(current);
        const ghost = sw.ghost;
        window.setTimeout(() => {
          sw.panels.forEach((p) => {
            p.style.transition = "";
            p.style.willChange = "";
          });
          if (el) el.style.transition = "";
          dropGhost(ghost);
          if (!handoff) clip(main, false);
        }, timing.ms + 30);
        return;
      }
      haptic("selection");
      const href = itemsRef.current[next].href;
      const timing = glide(sw.width + GAP - Math.abs(moved), along ? Math.abs(v) : 0);
      if (pager) remember(strip, itemsRef.current[current].href);
      const h: Handoff = { from: sw.dx < 0 ? "right" : "left", ghost: sw.ghost, until: 0, panels: sw.panels, main, stop: null, to: href, y: window.scrollY, paged: true };
      handoff = h;
      slideAway(h, strip, timing);
      if (el) {
        el.classList.remove("is-dragging");
        el.style.transition = `transform ${timing.ms}ms ${timing.ease}, width ${timing.ms}ms ${timing.ease}`;
        window.setTimeout(() => (el.style.transition = ""), timing.ms + 30);
      }
      inkAt(next);
      setPending(next);
      warm(next);
      watch(h, href);
      openAfterSlide(h);
    };
    main.classList.add("tabs-swipe");
    main.addEventListener("touchstart", onStart, { passive: true });
    main.addEventListener("touchmove", onMove, { passive: false });
    main.addEventListener("touchend", onEnd, { passive: true });
    main.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      main.classList.remove("tabs-swipe");
      main.removeEventListener("touchstart", onStart);
      main.removeEventListener("touchmove", onMove);
      main.removeEventListener("touchend", onEnd);
      main.removeEventListener("touchcancel", onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, pager]);

  const pills = look === "pills";
  return (
    <nav ref={nav} aria-label={label} className={pills ? `no-scrollbar flex gap-2 overflow-x-auto overscroll-x-contain scroll-px-4 ${className}` : `no-scrollbar overflow-x-auto ${className}`}>
      <div className={pills ? "contents" : "relative flex min-w-full"}>
        {items.map((x, i) => (
          <Link
            key={x.href}
            href={x.href}
            replace
            scroll={pager ? false : undefined}
            onPointerDown={() => warm(i)}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              haptic("selection");
              if (x.on) {
                // Back to the tab still on screen while another was on its way: the tap is taken back.
                if (handoff) return giveBack(handoff);
                // The tab already open, in a pager: back to its top, as on any feed.
                if (pager) {
                  e.preventDefault();
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }
                return;
              }
              if (i === shown) return;
              // The link opens the tab right after this, from the answer this asks for (see watch).
              warm(i);
              // A second tab tapped while the first is on its way: the same slide, a new destination.
              const strip = nav.current;
              if (handoff) {
                setPending(i);
                // The stand-in already on screen is the first tab's picture: this tab's takes its place.
                if (pager && strip && handoff.ghost) {
                  dropGhost(handoff.ghost);
                  handoff.ghost = makeGhost(strip, x.href);
                }
                watch(handoff, x.href);
                // While a page is being turned the link does not open the tab itself: the slide does,
                // when it ends.
                if (handoff.paged && performance.now() < handoff.until) e.preventDefault();
                return;
              }
              const h: Handoff = { from: i > shown ? "right" : "left", ghost: null, until: 0, panels: [], main: null, stop: null, to: x.href, y: window.scrollY, paged: false };
              // The tab being left keeps its place, to open there next time.
              if (pager && current >= 0) place.set(items[current].href, window.scrollY);
              if (pager && strip && current >= 0 && window.matchMedia("(pointer: coarse)").matches && !calm()) {
                // On a phone, whole pages side by side: a tap turns the page the way a swipe does.
                e.preventDefault();
                remember(strip, items[current].href);
                h.paged = true;
                handoff = h;
                setPending(i);
                watch(h, x.href);
                slideAway(h, strip);
                openAfterSlide(h);
                return;
              }
              handoff = h;
              setPending(i);
              watch(h, x.href);
              // Still waiting after a moment: the old screen slides away rather than sit under the new tab.
              window.setTimeout(() => {
                if (handoff === h && strip?.isConnected) slideAway(h, strip, SLIDE, true);
              }, 130);
            }}
            aria-current={x.on ? "page" : undefined}
            className={
              pills
                ? `flex-none ${i === shown ? "pill-on" : "pill"} ${x.phoneOnly ? "sm:hidden" : ""}`
                : `tap-row flex min-w-fit flex-1 items-stretch justify-center whitespace-nowrap text-[15px] active:scale-100 ${dense ? "h-[46px] px-2.5 sm:h-[52px] sm:px-4" : "h-[52px] px-4"} ${x.phoneOnly ? "sm:hidden" : ""}`
            }
          >
            <span ref={(el) => { labels.current[i] = el; }} className={pills ? "" : `relative flex items-center transition-colors duration-200 ${i === shown ? "font-bold text-ink" : "font-medium text-muted"}`}>
              {x.label}
              {/* Until the page is interactive, a plain bar under the current tab; then the sliding one takes over. */}
              {!pills && !ready && x.on && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1 rounded-full bg-green" />}
            </span>
          </Link>
        ))}
        {!pills && <span ref={ink} aria-hidden="true" className="tabs-ink" />}
      </div>
    </nav>
  );
}
