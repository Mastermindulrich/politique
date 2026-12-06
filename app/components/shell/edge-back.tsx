"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { haptic } from "@/lib/haptics";
import { backTarget, goBack } from "./back-button";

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
 * The screen behind is a picture taken here as it was left (`remember`, on every tap of a link):
 * a copy of what was on screen, which nothing in can be pressed. The real screen takes its place as
 * soon as it is drawn. With no picture (the screen was opened by a notification) grey rows in the
 * shape of a list stand in, on the page's own colour, never white.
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
/** For each address, the address it was opened from (by a tap on a link). */
const cameFrom = new Map<string, string>();
const KEEP = 8;

const here = () => window.location.pathname + window.location.search;

export function edgeBackOn(): boolean {
  if (typeof window === "undefined") return false;
  return (window as unknown as { PolitiqueEdgeBack?: boolean }).PolitiqueEdgeBack === true;
}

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
  if (!edgeBackOn()) return;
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

export function EdgeBack() {
  const router = useRouter();
  const pathname = usePathname();
  const landed = useRef<(() => void) | null>(null);

  // A screen opened by a tap on a link remembers the one it was opened from.
  const leaving = useRef<string | null>(null);
  useEffect(() => {
    const now = here();
    if (leaving.current && leaving.current !== now) cameFrom.set(now, leaving.current);
    leaving.current = null;
    landed.current?.();
  }, [pathname]);

  useEffect(() => {
    if (!edgeBackOn()) return;
    document.documentElement.classList.add("edge-back");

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
      leaving.current = from;
    };
    document.addEventListener("click", onClick, true);

    let s: Swipe | null = null;

    const clean = () => {
      for (const el of document.querySelectorAll(".edge-layer")) el.remove();
    };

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
      const prev = cameFrom.get(here());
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

    const glide = (el: HTMLElement | null, to: string, ms: number) => {
      if (!el) return;
      el.style.transition = `transform ${ms}ms cubic-bezier(.2,.8,.2,1), opacity ${ms}ms ease`;
      el.style.transform = to;
    };

    const onStart = (e: TouchEvent) => {
      s = null;
      if (e.touches.length !== 1) return;
      const p = e.touches[0];
      if (p.clientX > EDGE) return;
      const html = document.documentElement;
      // Sheets, menus and the photo viewer have their own ways out.
      if (html.classList.contains("overlay-open") || document.querySelector(".edge-layer")) return;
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
      // The picture stays until the real screen is drawn under it, then fades.
      let gone = false;
      const done = () => {
        if (gone) return;
        gone = true;
        landed.current = null;
        const back = sw.back;
        sw.front?.remove();
        if (!back) return clean();
        back.style.transition = "opacity .14s ease";
        back.style.opacity = "0";
        window.setTimeout(clean, 160);
      };
      window.setTimeout(() => {
        landed.current = () => requestAnimationFrame(() => requestAnimationFrame(() => window.setTimeout(done, 40)));
        goBack(router);
      }, ms);
      // Never left over a page that did not change (an address the app could not leave).
      window.setTimeout(done, ms + 2500);
    };

    window.addEventListener("touchstart", onStart, { capture: true, passive: true });
    window.addEventListener("touchmove", onMove, { capture: true, passive: false });
    window.addEventListener("touchend", onEnd, { capture: true, passive: true });
    window.addEventListener("touchcancel", onEnd, { capture: true, passive: true });
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("touchstart", onStart, { capture: true });
      window.removeEventListener("touchmove", onMove, { capture: true });
      window.removeEventListener("touchend", onEnd, { capture: true });
      window.removeEventListener("touchcancel", onEnd, { capture: true });
      clean();
    };
  }, [router]);

  return null;
}

function canGoBack() {
  try {
    return Number(sessionStorage.getItem("nav-depth") || 0) > 1 && history.length > 1;
  } catch {
    return false;
  }
}
