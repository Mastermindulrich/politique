"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import { androidShell } from "@/lib/android-shell";
import { backLayers, closeTopLayer, watchBackLayers } from "@/lib/back";
import { haptic } from "@/lib/haptics";
import { settle } from "@/lib/html-settle";
import { androidBuild, inBubble, isNativeApp } from "@/lib/native";
import { backTarget, goBack, onGoingBack } from "./back-button";

/**
 * Swipe from the left edge to go back, inside the iPhone app: the screen follows the finger and the
 * screen behind it is already there, as in any iPhone app.
 *
 * Why the page does this itself instead of the web view (WKWebView's back-forward gesture, which
 * the app used until build 59): that gesture is made for websites and goes wrong in an app whose
 * screens are opened by script, as every screen here is.
 *  - It does not go back one screen. It skips every history step that script added without a tap
 *    in progress, and Next.js adds each new screen just after the tap has been handled, so the
 *    swipe aims at the first page the app loaded, several screens back.
 *  - What it shows under the finger is a picture WebKit took of that page when it was left. It
 *    keeps few of them and drops them when memory runs low or the app goes to the background;
 *    without one it draws plain white. That is the blank screen people saw when swiping back from
 *    a conversation instead of their list of conversations.
 *
 * So the app turns its gesture off (MainViewController.swift) and says so with
 * `window.PolitiqueEdgeBack`; only then does this one switch on, so a build that still has the
 * native gesture never gets two. The way back is the back arrow's own (`goBack`): one screen, or
 * the page the arrow names when the screen was opened first (a notification, a shared link).
 *
 * The screen behind is the real one as it was left: a picture of each screen is kept up to date
 * while it is on screen (`remember`: when it settles, after a scroll, after it changes, and at the
 * tap that leaves it), so whichever way it was left, the swipe shows it exactly as it was. Nothing
 * in a picture can be pressed; the real screen takes its place as soon as it is drawn. A screen
 * opened first (a notification, a shared link) has nothing behind it in this visit: the page its
 * back arrow names (the conversations list for a conversation) is fetched while it is open and its
 * first screen kept as the picture. Grey rows only stand in if that page could not be fetched
 * (no network).
 *
 * Android has its own back gesture (a swipe from either edge, or the back button) and the app
 * hands it to this file through `window.PolitiqueBack` (mobile/android MainActivity.java, from the
 * second shell version on). The same pictures serve it, drawn the Android way: the screen being
 * left shrinks under the finger with round corners, the screen it goes back to shows behind, and
 * letting go either finishes the move or puts the screen back. One gesture, one step: an open
 * sheet, the photo viewer, the full-screen call or the stories close first (lib/back.ts); one of
 * the bar's other tabs goes back to the home tab; and on the home tab the gesture is left to
 * Android, which shows the phone's home screen behind the app and leaves it.
 */

/** How far in from the left edge a touch has to start to be a swipe back. */
const EDGE = 20;
/** Let go past this share of the screen, or throw faster than this (px/ms), and it goes back. */
const FAR = 0.35;
const FLICK = 0.35;
const PARALLAX = 0.3;

type Picture = { box: HTMLElement; at: number };
/** The screens left, by address, newest last. */
const pictures = new Map<string, Picture>();
/** For each address, the address it was opened from (any way forward, not a move back). */
const cameFrom = new Map<string, string>();
const KEEP = 8;

const here = () => window.location.pathname + window.location.search;

export function edgeBackOn(): boolean {
  if (typeof window === "undefined") return false;
  return (window as unknown as { PolitiqueEdgeBack?: boolean }).PolitiqueEdgeBack === true;
}

/** The Android app, from the shell version that hands its back gesture to the page. */
export function androidBackOn(): boolean {
  return typeof window !== "undefined" && isNativeApp() && androidBuild() >= 2;
}

/** Either way back needs the pictures of the screens left. */
const picturesOn = () => edgeBackOn() || androidBackOn();

/** Where back leaves the app instead of going anywhere: the home tab, and a visitor's first screen. */
const EXITS = new Set(["/accueil", "/rejoindre", "/"]);
/**
 * In a conversation's bubble (lib/native.ts, inBubble) the conversation it was opened on is the
 * first screen: back from it folds the bubble.
 */
const BUBBLE_HOME = typeof window !== "undefined" && inBubble() ? window.location.pathname : null;
const isExit = (path: string) => EXITS.has(path) || path === BUBBLE_HOME;
/** The bar's other tabs: back from one of them goes to the home tab, as in any Android app. */
const HOME_TABS = new Set(["/explorer", "/ma-commune", "/messages"]);

type BackPlan = { kind: "exit" } | { kind: "layer" } | { kind: "page"; behind: string; go: () => void };
type Router = { back: () => void; replace: (href: string) => void };

/** What one back does from here. */
function backPlan(router: Router): BackPlan {
  if (backLayers() > 0) return { kind: "layer" };
  const path = window.location.pathname;
  if (isExit(path)) return { kind: "exit" };
  if (HOME_TABS.has(path)) return { kind: "page", behind: "/accueil", go: () => router.replace("/accueil") };
  return { kind: "page", behind: behindHere(), go: () => goBack(router) };
}

/** What the Android app calls (MainActivity.java, listenBack). */
type PolitiqueBack = {
  /** The gesture began: `edge` 0 from the left, 1 from the right; `y` where the finger is. */
  start: (edge: number, y: number) => void;
  /** `p` from 0 to 1 as the finger travels. */
  progress: (p: number, y: number) => void;
  cancel: () => void;
  /** Go back. true: done here. "exit": leave the app. Anything else: the web view's own back. */
  commit: () => true | "exit" | null;
};

/**
 * A copy of `node` holding only what shows on screen. What is above keeps its place as an empty box
 * of the same size, so everything kept sits exactly where it sat; below the screen nothing is kept.
 */
function visibleCopy(node: HTMLElement, height: number): HTMLElement {
  const copy = node.cloneNode(false) as HTMLElement;
  for (const child of Array.from(node.childNodes)) {
    if (!(child instanceof HTMLElement)) {
      copy.appendChild(child.cloneNode(true));
      continue;
    }
    const pos = getComputedStyle(child).position;
    // Bars and layers fixed to the screen are always on it.
    if (pos === "fixed") {
      copy.appendChild(child.cloneNode(true));
      continue;
    }
    const r = child.getBoundingClientRect();
    const out = (r.width > 0 || r.height > 0) && (r.bottom < 0 || r.top > height);
    if (out && pos !== "sticky") {
      const hollow = child.cloneNode(false) as HTMLElement;
      hollow.style.cssText += `;box-sizing:border-box;width:${r.width}px;height:${r.height}px;min-height:0;flex:none;visibility:hidden`;
      copy.appendChild(hollow);
      continue;
    }
    copy.appendChild(r.height > height && child.childElementCount ? visibleCopy(child, height) : child.cloneNode(true));
  }
  return copy;
}

/**
 * The screen as it is now, as a full-screen picture. Fixed bars land where they are, because the
 * layer the picture is shown in is fixed to the screen and moves by transform, which makes it what
 * they are placed against. The page itself is shifted by how far it was scrolled.
 */
function picture(): HTMLElement | null {
  try {
    const box = document.createElement("div");
    const page = document.createElement("div");
    page.className = "edge-page";
    page.style.top = `${-window.scrollY}px`;
    const height = window.innerHeight;
    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (/^(SCRIPT|STYLE|TEMPLATE|LINK|NEXT-ROUTE-ANNOUNCER)$/.test(child.tagName)) continue;
      if (child.matches(".tab-shots, .edge-layer, .tab-ghost, [data-edge-skip]")) continue;
      if (getComputedStyle(child).display === "none") continue;
      page.appendChild(visibleCopy(child, height));
    }
    box.appendChild(page);
    box.className = "tab-shot edge-shot";
    box.setAttribute("inert", "");
    box.setAttribute("aria-hidden", "true");
    box.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
    box.querySelectorAll("iframe, video, audio, script, template, link, style, canvas").forEach((e) => e.remove());
    // What the page was showing in its own scrolling lists (a conversation, a strip) is kept.
    return box;
  } catch {
    return null;
  }
}

/** Keeps a picture of the screen being left, under its address. */
export function remember(href = here()) {
  if (!picturesOn()) return;
  // Not while a swipe's own pictures are on screen, or of a page under a sheet.
  if (document.querySelector(".edge-layer:not(.edge-shelf)") || document.documentElement.classList.contains("overlay-open")) return;
  const box = picture();
  if (!box) return;
  // Scrolled lists inside the page come back where they were (a conversation is one).
  keepScrolls(box);
  pictures.delete(href);
  pictures.set(href, { box, at: Date.now() });
  while (pictures.size > KEEP) pictures.delete(pictures.keys().next().value as string);
}

/** A copy loses where its scrolling lists were; they are put back from the live page. */
function keepScrolls(box: HTMLElement) {
  const live = Array.from(document.querySelectorAll<HTMLElement>("[data-chat-log], [data-keep-scroll]"));
  const copies = Array.from(box.querySelectorAll<HTMLElement>("[data-chat-log], [data-keep-scroll]"));
  live.forEach((el, i) => {
    const c = copies[i];
    if (c) c.dataset.edgeScroll = String(el.scrollTop);
  });
}

function restoreScrolls(box: HTMLElement) {
  box.querySelectorAll<HTMLElement>("[data-edge-scroll]").forEach((el) => {
    el.scrollTop = Number(el.dataset.edgeScroll) || 0;
  });
}

/** Removes from a fetched page what lies below its first screen: it would never be seen. */
function trim(node: Element, limit: number) {
  let cut = false;
  for (const child of Array.from(node.children)) {
    // Bars fixed to the screen (the bottom bar comes last in the page) are always kept.
    if (getComputedStyle(child).position === "fixed") continue;
    if (cut) {
      child.remove();
      continue;
    }
    const r = child.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    if (r.top > limit) {
      cut = true;
      child.remove();
    } else if (r.bottom > limit && child.childElementCount) trim(child, limit);
  }
}

const fetching = new Set<string>();

/**
 * The first screen of a page not seen in this visit, as the server draws it, kept as its picture.
 * Only used where there is no real picture: one taken on screen always wins.
 */
async function fetchPicture(href: string) {
  if (pictures.has(href) || fetching.has(href)) return;
  const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  fetching.add(href);
  try {
    const res = await fetch(href, { credentials: "same-origin", headers: { accept: "text/html" } });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/html")) return;
    const doc = new DOMParser().parseFromString(await res.text(), "text/html");
    settle(doc);
    if (pictures.has(href)) return;
    const page = document.createElement("div");
    page.className = "edge-page";
    page.style.top = "0px";
    for (const child of Array.from(doc.body.children)) {
      if (/^(SCRIPT|STYLE|TEMPLATE|LINK|NEXT-ROUTE-ANNOUNCER|NOSCRIPT)$/.test(child.tagName)) continue;
      if ((child as HTMLElement).hidden) continue;
      page.appendChild(document.importNode(child, true));
    }
    const box = document.createElement("div");
    box.className = "tab-shot edge-shot";
    box.setAttribute("inert", "");
    box.setAttribute("aria-hidden", "true");
    box.appendChild(page);
    box.querySelectorAll("[id]").forEach((e) => e.removeAttribute("id"));
    box.querySelectorAll("iframe, video, audio, script, template, link, style, canvas, noscript").forEach((e) => e.remove());
    box.querySelectorAll("img").forEach((img, i) => i < 16 && img.setAttribute("loading", "eager"));
    // Laid out once, out of sight, to cut what is below the first screen.
    const shelf = document.createElement("div");
    shelf.className = "edge-layer edge-shelf";
    shelf.appendChild(box);
    document.body.appendChild(shelf);
    trim(page, window.innerHeight);
    shelf.remove();
    if (pictures.has(href)) return;
    pictures.set(href, { box, at: Date.now() });
    while (pictures.size > KEEP) pictures.delete(pictures.keys().next().value as string);
  } catch {
    // Offline: the grey rows stand in.
  } finally {
    fetching.delete(href);
  }
}

/** Where a swipe back from this screen lands, the same place `goBack` takes it. */
function behindHere(): string {
  return cameFrom.get(here()) ?? (canGoBack() ? "" : (backTarget() ?? "/accueil"));
}

function stand_in(): HTMLElement {
  const box = document.createElement("div");
  box.className = "edge-shot";
  const row = (third: boolean) =>
    `<div class="flex gap-3 border-b border-line px-4 py-4"><div class="skeleton h-10 w-10 flex-none !rounded-full"></div><div class="min-w-0 flex-1"><div class="skeleton h-3.5 w-40"></div><div class="skeleton mt-3 h-3.5 w-full"></div><div class="skeleton mt-2 h-3.5 w-[82%]"></div>${third ? '<div class="skeleton mt-2 h-3.5 w-[55%]"></div>' : ""}</div></div>`;
  box.innerHTML = `<div style="padding-top:calc(env(safe-area-inset-top) + 64px)">${[true, false, true, false, true, false, true, false].map(row).join("")}</div>`;
  return box;
}

function layer(z: number, content: HTMLElement): HTMLElement {
  const el = document.createElement("div");
  el.className = "edge-layer";
  el.setAttribute("aria-hidden", "true");
  el.style.zIndex = String(z);
  el.appendChild(content);
  document.body.appendChild(el);
  return el;
}

type Swipe = {
  x: number;
  y: number;
  lock: "x" | "y" | null;
  dx: number;
  width: number;
  trail: { t: number; x: number }[];
  front: HTMLElement | null;
  back: HTMLElement | null;
  shade: HTMLElement | null;
};

const useIsoLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function EdgeBack() {
  const router = useRouter();
  const pathname = usePathname();
  const landed = useRef<(() => void) | null>(null);
  const rootCheck = useRef<(() => void) | null>(null);

  // Each screen remembers the one it was opened from, whichever way it was opened (a link, a
  // notification, a button that navigates), unless it was reached by going back.
  const last = useRef<string | null>(null);
  const wentBack = useRef(false);
  // The move from one screen to the next, drawn before the new one is first painted.
  useIsoLayout(() => {
    const now = here();
    if (last.current && last.current !== now) {
      if (wentBack.current) leaveByTheSide();
      else slideIn(last.current);
    }
  }, [pathname]);
  useEffect(() => {
    const now = here();
    if (last.current && last.current !== now && !wentBack.current) cameFrom.set(now, last.current);
    wentBack.current = false;
    last.current = now;
    landed.current?.();
    if (!picturesOn()) return;
    // The screen's picture is taken once it has settled, and the page behind it is fetched if
    // this visit has never shown it.
    const t1 = window.setTimeout(() => remember(), 700);
    const t2 = window.setTimeout(() => {
      const behind = behindHere();
      if (behind && !pictures.has(behind)) void fetchPicture(behind);
    }, 1200);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [pathname]);

  useEffect(() => {
    // A sheet closing is a step back in the history as well, but on the same screen.
    const onPop = () => {
      if (here() !== last.current) wentBack.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // The pictures are kept up to date for both ways back (the iPhone's edge swipe, Android's gesture).
  useEffect(() => {
    if (!picturesOn()) return;

    // Every way forward that starts with a tap on a link: the screen is pictured as it is left.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const from = here();
      if (url.pathname + url.search === from) return;
      remember(from);
    };
    document.addEventListener("click", onClick, true);

    // The picture follows the screen: after a scroll stops and after the page changes (new
    // messages, a list that loaded), never while a finger is on the glass or a swipe is running.
    let refresh = 0;
    let lastShot = 0;
    const soon = (ms: number) => {
      window.clearTimeout(refresh);
      refresh = window.setTimeout(() => {
        if (swiping || document.querySelector(".edge-layer:not(.edge-shelf)") || document.documentElement.classList.contains("overlay-open")) return soon(600);
        // At most every second and a half (three on Android, where modest phones are the rule): a
        // busy page (a call, a typing indicator) costs little.
        const wait = lastShot + (edgeBackOn() ? 1500 : 3000) - Date.now();
        if (wait > 0) return soon(wait);
        lastShot = Date.now();
        remember();
      }, ms);
    };
    const onScroll = () => soon(250);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    const watch = new MutationObserver((list) => {
      if (list.every((m) => (m.target as Element).closest?.(".edge-layer, .tab-shots, .tab-ghost"))) return;
      soon(800);
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("scroll", onScroll, { capture: true });
      watch.disconnect();
      window.clearTimeout(refresh);
    };
  }, []);

  // iPhone: the swipe from the left edge.
  useEffect(() => {
    if (!edgeBackOn()) return;
    onGoingBack(holdForBack);
    document.documentElement.classList.add("edge-back");

    let s: Swipe | null = null;

    const paint = (dx: number) => {
      if (!s?.front || !s.back) return;
      const t = Math.min(1, Math.max(0, dx / s.width));
      s.front.style.transform = `translate3d(${dx}px,0,0)`;
      s.back.style.transform = `translate3d(${-s.width * PARALLAX * (1 - t)}px,0,0)`;
      if (s.shade) s.shade.style.opacity = String(0.22 * (1 - t));
    };

    const begin = (sw: Swipe) => {
      clean();
      const front = picture();
      if (!front) return false;
      keepScrolls(front);
      const prev = behindHere();
      const pic = prev ? pictures.get(prev) : undefined;
      const behind = pic ? (pic.box.cloneNode(true) as HTMLElement) : stand_in();
      sw.back = layer(2147483600, behind);
      // Scroll positions only take once the copy is in the page.
      restoreScrolls(behind);
      const shade = document.createElement("div");
      shade.className = "edge-shade";
      sw.back.appendChild(shade);
      sw.shade = shade;
      sw.front = layer(2147483601, front);
      sw.front.classList.add("edge-front");
      restoreScrolls(front);
      return true;
    };

    const onStart = (e: TouchEvent) => {
      s = null;
      swiping = false;
      if (e.touches.length !== 1) return;
      const p = e.touches[0];
      if (p.clientX > EDGE) return;
      const html = document.documentElement;
      // Sheets, menus and the photo viewer have their own ways out.
      if (html.classList.contains("overlay-open") || document.querySelector(".edge-layer:not(.edge-shelf)")) return;
      if (!backTarget() && !canGoBack()) return;
      s = { x: p.clientX, y: p.clientY, lock: null, dx: 0, width: window.innerWidth, trail: [], front: null, back: null, shade: null };
      // The edge is ours: a swipe here is not a swipe to reply or a press on what is under it.
      e.stopPropagation();
    };

    const onMove = (e: TouchEvent) => {
      if (!s || s.lock === "y") return;
      const p = e.touches[0];
      const dx = p.clientX - s.x;
      const dy = p.clientY - s.y;
      if (!s.lock) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) {
          e.stopPropagation();
          return;
        }
        if (dx <= 0 || Math.abs(dx) < Math.abs(dy) * 1.1) {
          s.lock = "y";
          return;
        }
        s.lock = "x";
        s.x = p.clientX;
        if (!begin(s)) {
          s = null;
          return;
        }
        swiping = true;
      }
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      s.dx = Math.max(0, p.clientX - s.x);
      s.trail.push({ t: e.timeStamp, x: p.clientX });
      if (s.trail.length > 8) s.trail.shift();
      paint(s.dx);
    };

    const onEnd = (e: TouchEvent) => {
      const sw = s;
      s = null;
      swiping = false;
      if (!sw || sw.lock !== "x") return;
      e.stopPropagation();
      const last = sw.trail[sw.trail.length - 1];
      const from = last ? (sw.trail.find((q) => last.t - q.t <= 100) ?? last) : null;
      const v = last && from && last.t > from.t && e.timeStamp - last.t < 90 ? (last.x - from.x) / (last.t - from.t) : 0;
      const go = (sw.dx > sw.width * FAR && v > -0.2) || (v > FLICK && sw.dx > 16);
      const ms = Math.round(Math.min(320, Math.max(160, ((go ? sw.width - sw.dx : sw.dx) / Math.max(Math.abs(v), 1)) * 1.4)));
      if (!go) {
        glide(sw.front, "translate3d(0,0,0)", ms);
        glide(sw.back, `translate3d(${-sw.width * PARALLAX}px,0,0)`, ms);
        if (sw.shade) sw.shade.style.transition = `opacity ${ms}ms ease`;
        if (sw.shade) sw.shade.style.opacity = "0.22";
        window.setTimeout(clean, ms + 30);
        return;
      }
      haptic("light");
      glide(sw.front, `translate3d(${sw.width}px,0,0)`, ms);
      glide(sw.back, "translate3d(0,0,0)", ms);
      if (sw.shade) {
        sw.shade.style.transition = `opacity ${ms}ms ease`;
        sw.shade.style.opacity = "0";
      }
      land(sw.front, sw.back, landed, () => goBack(router), ms);
    };

    window.addEventListener("touchstart", onStart, { capture: true, passive: true });
    window.addEventListener("touchmove", onMove, { capture: true, passive: false });
    window.addEventListener("touchend", onEnd, { capture: true, passive: true });
    window.addEventListener("touchcancel", onEnd, { capture: true, passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart, { capture: true });
      window.removeEventListener("touchmove", onMove, { capture: true });
      window.removeEventListener("touchend", onEnd, { capture: true });
      window.removeEventListener("touchcancel", onEnd, { capture: true });
      clean();
    };
  }, [router]);

  // Android: the phone's back gesture and back button (see the top of this file).
  useEffect(() => {
    if (!androidBackOn()) return;
    type Live = { plan: BackPlan; front: HTMLElement | null; back: HTMLElement | null; shade: HTMLElement | null; panel: HTMLElement | null; dir: 1 | -1; y0: number; w: number; h: number; dy: number };
    let g: Live | null = null;

    // Android's own curve for this gesture: quick at first, then it eases to a stop.
    const ease = (p: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);

    const paint = (p: number, y: number) => {
      if (!g) return;
      const t = ease(p);
      if (g.panel) {
        // A sheet steps back a little under the gesture, from its foot.
        g.panel.style.transform = `scale(${(1 - 0.08 * t).toFixed(4)})`;
        return;
      }
      if (!g.front) return;
      // Shrinks to nine tenths and drifts toward the side the finger moves to, far enough to show
      // a strip of the screen behind; it also follows the finger up and down a little.
      const dx = g.dir * (Math.max(0, g.w * 0.05 - 8) + g.w * 0.06) * t;
      g.dy = Math.max(-1, Math.min(1, (y - g.y0) / g.h)) * Math.max(0, g.h * 0.05 - 8) * t;
      g.front.style.transform = `translate3d(${dx.toFixed(1)}px,${g.dy.toFixed(1)}px,0) scale(${(1 - 0.1 * t).toFixed(4)})`;
      g.front.style.borderRadius = `${(28 * t).toFixed(1)}px`;
      if (g.shade) g.shade.style.opacity = (0.42 - 0.22 * t).toFixed(3);
    };

    const api: PolitiqueBack = {
      start(edge, y) {
        clean();
        swiping = false;
        g = null;
        const plan = backPlan(router);
        const live: Live = { plan, front: null, back: null, shade: null, panel: null, dir: edge === 1 ? -1 : 1, y0: y, w: window.innerWidth, h: window.innerHeight, dy: 0 };
        g = live;
        if (plan.kind === "layer") {
          const panels = document.querySelectorAll<HTMLElement>('[role="dialog"].sheet-rise');
          const panel = panels[panels.length - 1];
          if (!panel) return;
          // A CSS animation that has finished still wins over anything set on the element.
          panel.style.animation = "none";
          panel.style.transition = "none";
          panel.style.transformOrigin = "50% 100%";
          live.panel = panel;
          return;
        }
        if (plan.kind !== "page") return;
        const front = picture();
        if (!front) return;
        keepScrolls(front);
        const pic = plan.behind ? pictures.get(plan.behind) : undefined;
        const behind = pic ? (pic.box.cloneNode(true) as HTMLElement) : stand_in();
        live.back = layer(2147483600, behind);
        restoreScrolls(behind);
        const shade = document.createElement("div");
        shade.className = "edge-shade";
        shade.style.opacity = "0.42";
        live.back.appendChild(shade);
        live.shade = shade;
        live.front = layer(2147483601, front);
        live.front.classList.add("edge-front", "back-shrink");
        restoreScrolls(front);
        swiping = true;
      },
      progress(p, y) {
        paint(p, y);
      },
      cancel() {
        const live = g;
        g = null;
        swiping = false;
        if (!live) return;
        if (live.panel) {
          live.panel.style.transition = "transform .2s cubic-bezier(.2,.8,.2,1)";
          live.panel.style.transform = "";
          return;
        }
        if (!live.front) return;
        const ms = 200;
        glide(live.front, "translate3d(0,0,0) scale(1)", ms);
        live.front.style.transition += `, border-radius ${ms}ms ease`;
        live.front.style.borderRadius = "0px";
        if (live.shade) {
          live.shade.style.transition = `opacity ${ms}ms ease`;
          live.shade.style.opacity = "0.42";
        }
        window.setTimeout(clean, ms + 30);
      },
      commit() {
        const live = g;
        g = null;
        swiping = false;
        // The back button, or a flick too quick to be followed: there was no gesture to draw.
        const plan = live?.plan ?? backPlan(router);
        if (plan.kind === "layer") {
          const panel = live?.panel;
          // Should the layer on top turn out not to be that sheet, the sheet takes its place again.
          if (panel) window.setTimeout(() => panel.isConnected && !panel.style.transform.includes("translate") && (panel.style.transform = ""), 400);
          if (closeTopLayer()) return true;
          // Nothing closed after all: the screen itself goes back.
          const page = backPlan(router);
          if (page.kind === "exit") return "exit";
          if (page.kind === "page") page.go();
          return true;
        }
        if (plan.kind === "exit") {
          clean();
          return "exit";
        }
        if (!live?.front || !live.back) {
          clean();
          plan.go();
          return true;
        }
        // The shrunk screen leaves by the side it was drifting to; the one behind takes the light.
        const ms = 210;
        glide(live.front, `translate3d(${live.dir * live.w}px,${live.dy.toFixed(1)}px,0) scale(.9)`, ms);
        if (live.shade) {
          live.shade.style.transition = `opacity ${ms}ms ease`;
          live.shade.style.opacity = "0";
        }
        land(live.front, live.back, landed, plan.go, ms);
        return true;
      },
    };
    (window as unknown as { PolitiqueBack?: PolitiqueBack }).PolitiqueBack = api;

    // On the app's first screen with nothing open, the gesture is Android's: the phone's home
    // screen shows behind the app while the finger moves. The app is told each time that changes.
    let told: boolean | null = null;
    const tell = () => {
      const root = backLayers() === 0 && isExit(window.location.pathname);
      if (root === told) return;
      told = root;
      void androidShell().then((a) => a?.shell.backState({ root }).catch(() => {}));
    };
    rootCheck.current = tell;
    tell();
    const off = watchBackLayers(tell);
    return () => {
      off();
      rootCheck.current = null;
      delete (window as unknown as { PolitiqueBack?: PolitiqueBack }).PolitiqueBack;
      clean();
    };
  }, [router]);

  // Each new screen: is this the one back leaves the app from?
  useEffect(() => {
    rootCheck.current?.();
  }, [pathname]);

  return null;
}

/* ------------------------------------------------------------------ *
 * The move from one screen to the next, in the apps
 * ------------------------------------------------------------------ */

/** Screens the bar leads to: they take each other's place, they do not slide (as on X, WhatsApp). */
const FLAT = new Set(["/accueil", "/explorer", "/ma-commune", "/messages", "/rejoindre", "/connexion", "/bienvenue", "/"]);

function canMove(): boolean {
  return picturesOn() && window.innerWidth < 640 && !matchMedia("(prefers-reduced-motion: reduce)").matches && !swiping;
}

/**
 * A screen opened from another one comes in the way the phone's own apps do it. iPhone: it slides
 * over from the right while the one it covers drifts left and darkens. Android: a short step in from
 * the right as it appears (Material's shared axis). It starts with the tap, on the outline or the
 * known content if the rest is not there yet, and never holds anything back: the new screen is live
 * from its first frame.
 */
function slideIn(from: string) {
  if (FLAT.has(window.location.pathname) || !canMove()) return;
  const main = document.querySelector<HTMLElement>("main");
  if (!main?.animate) return;
  if (!edgeBackOn()) {
    main.animate(
      [
        { transform: "translate3d(36px,0,0)", opacity: 0.2 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 210, easing: "cubic-bezier(.05,.7,.1,1)" },
    );
    return;
  }
  const pic = pictures.get(from);
  // Only the picture taken by this very tap: an older one would show the wrong place.
  if (!pic || Date.now() - pic.at > 2500) return;
  clean();
  const under = layer(0, pic.box.cloneNode(true) as HTMLElement);
  restoreScrolls(under);
  const shade = document.createElement("div");
  shade.className = "edge-shade";
  shade.style.opacity = "0.18";
  under.appendChild(shade);
  main.classList.add("screen-over");
  const how = { duration: 340, easing: "cubic-bezier(.32,.72,0,1)" };
  under.animate([{ transform: "none" }, { transform: `translate3d(${-PARALLAX * 100}%,0,0)` }], how);
  shade.animate([{ opacity: 0 }, { opacity: 0.18 }], how);
  const over = main.animate([{ transform: "translate3d(100%,0,0)" }, { transform: "none" }], how);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    main.classList.remove("screen-over");
    under.remove();
  };
  over.onfinish = over.oncancel = end;
  window.setTimeout(end, how.duration + 200);
}

/** iPhone, back arrow tapped: the screen being left, held as a picture until the one behind is there. */
let leavingBy: HTMLElement | null = null;
function holdForBack() {
  if (!edgeBackOn() || !canMove() || document.querySelector(".edge-layer:not(.edge-shelf)")) return;
  const front = picture();
  if (!front) return;
  keepScrolls(front);
  const el = layer(2147483601, front);
  el.classList.add("edge-front");
  restoreScrolls(front);
  leavingBy = el;
  // Never left over a screen that did not change.
  window.setTimeout(() => {
    if (leavingBy === el) leaveByTheSide();
  }, 700);
}

function leaveByTheSide() {
  const el = leavingBy;
  leavingBy = null;
  if (!el?.isConnected) return;
  const out = el.animate([{ transform: "none" }, { transform: "translate3d(100%,0,0)" }], { duration: 320, easing: "cubic-bezier(.32,.72,0,1)", fill: "forwards" });
  out.onfinish = () => el.remove();
  window.setTimeout(() => el.remove(), 520);
}

/** True while a way back is being drawn: the pictures are not retaken under it. */
let swiping = false;

function clean() {
  for (const el of document.querySelectorAll(".edge-layer:not(.edge-shelf)")) el.remove();
}

function glide(el: HTMLElement | null, to: string, ms: number) {
  if (!el) return;
  el.style.transition = `transform ${ms}ms cubic-bezier(.2,.8,.2,1), opacity ${ms}ms ease`;
  el.style.transform = to;
}

/**
 * The move back itself, once the pictures have finished sliding: `go` changes the screen, and the
 * picture of the screen behind stays until the real one is drawn under it, then fades.
 */
function land(front: HTMLElement | null, back: HTMLElement | null, landed: React.MutableRefObject<(() => void) | null>, go: () => void, ms: number) {
  let gone = false;
  const done = () => {
    if (gone) return;
    gone = true;
    landed.current = null;
    front?.remove();
    if (!back) return clean();
    back.style.transition = "opacity .14s ease";
    back.style.opacity = "0";
    window.setTimeout(clean, 160);
  };
  window.setTimeout(() => {
    landed.current = () => requestAnimationFrame(() => requestAnimationFrame(() => window.setTimeout(done, 40)));
    go();
  }, ms);
  // Never left over a page that did not change (an address the app could not leave).
  window.setTimeout(done, ms + 2500);
}

function canGoBack() {
  try {
    return Number(sessionStorage.getItem("nav-depth") || 0) > 1 && history.length > 1;
  } catch {
    return false;
  }
}
