"use client";

import { useEffect, useRef } from "react";
import { isNativeApp } from "@/lib/native";
import { barCovered, watchBarCover } from "@/lib/bar-cover";

/**
 * Apple's own Liquid Glass tab bar in the iPhone app (iOS 26 and later), drawn by
 * mobile/ios/App/App/PolitiqueTabBarPlugin.swift exactly where the page's bar sits. A web page
 * cannot bend the picture behind it at its edges the way Instagram's and YouTube's bars do; only the
 * system's glass can (Ulrich, 2026-12-09).
 *
 * The page's bar stays in the page, invisible but in place: it keeps every rule it already has (where
 * it is, the current tab, badges, fading on scroll, coming back on a tap). This hook copies that onto
 * the native bar and sends its taps back to the page's tabs.
 *
 * The native bar floats above the whole page, so no layer of the page can cover it: it must be told
 * to go. It follows one rule, the same one the page's bar follows (lib/bar-cover.ts): any layer over
 * the screen (a call, a sheet, a conversation, a live, the keyboard, the tour) takes it away at once,
 * with no guessing. As a second safety, it also only shows while the page's own bar is really what
 * the page shows at the bar's spot. On the website, on Android and below iOS 26 nothing here runs.
 */
export type NativeCell = { symbol: string; on: boolean; big?: boolean; badge?: string; avatar?: string; label: string };

type Plugin = {
  available(): Promise<{ ok: boolean }>;
  show(o: { frame: { x: number; y: number; width: number; height: number }; items: NativeCell[]; dark: boolean; fade: number }): Promise<{ shown: boolean }>;
  fade(o: { p: number; glide: boolean }): Promise<void>;
  hide(): Promise<void>;
  addListener(event: "tap", fn: (d: { index: number }) => void): Promise<{ remove: () => Promise<void> }>;
};

// Boxed: a Capacitor plugin proxy is a thenable and must never resolve a promise (see lib/native.ts).
let plugin: Promise<{ P: Plugin } | null> | null = null;
function load() {
  plugin ??= import("@capacitor/core")
    .then(async ({ registerPlugin, Capacitor }) => {
      if (Capacitor.getPlatform() !== "ios") return null;
      const P = registerPlugin<Plugin>("PolitiqueTabBar");
      const { ok } = await P.available().catch(() => ({ ok: false }));
      return ok ? { P } : null;
    })
    .catch(() => null);
  return plugin;
}

const CLASS = "native-tabbar";

export function useNativeTabBar(track: React.RefObject<HTMLElement | null>, cells: NativeCell[], tap: (index: number) => void, enabled: boolean) {
  const latest = useRef({ cells, tap });
  latest.current = { cells, tap };
  const sync = useRef<() => void>(() => {});
  const key = JSON.stringify(cells);

  useEffect(() => {
    if (!enabled || !isNativeApp()) return;
    const html = document.documentElement;
    const bar = track.current;
    let P: Plugin | null = null;
    let gone = false;
    let shown = false;
    // What the page wants right now. A show still on its way when the bar must go is taken back.
    let want = false;
    let asked = false;
    // The last order sent to the app, so the same "hide" is not sent over and over.
    let told: "show" | "hide" = "hide";
    let fade = 0;
    let sentFade = -1;
    let sent = "";
    let frame = 0;
    let remove: (() => Promise<void>) | null = null;

    // What the page itself shows where its bar is: the bar, or something on top of it.
    const free = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 20) return null;
      if (r.bottom <= 0 || r.top >= window.innerHeight) return null;
      // A faded bar lets taps through; for this question it must answer for itself.
      const pe = el.style.pointerEvents;
      el.style.pointerEvents = "auto";
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      el.style.pointerEvents = pe;
      return hit && el.contains(hit) ? r : null;
    };
    const dark = () => getComputedStyle(html).colorScheme.includes("dark") || html.dataset.theme === "dark";

    const drop = () => {
      want = false;
      if (told === "hide") return;
      told = "hide";
      shown = false;
      sent = "";
      html.classList.remove(CLASS);
      P?.hide().catch(() => {});
    };
    const check = () => {
      frame = 0;
      const el = track.current;
      if (gone || !P || !el) return;
      if (barCovered()) return drop();
      const r = free(el);
      if (!r) return drop();
      const msg = JSON.stringify([Math.round(r.left * 2), Math.round(r.top * 2), Math.round(r.width * 2), Math.round(r.height * 2), latest.current.cells, dark()]);
      if ((shown || asked) && msg === sent) return;
      sent = msg;
      want = true;
      asked = true;
      told = "show";
      // The bar's layout box, without the fade's shrink: the native bar shrinks itself.
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const x = r.left + (r.width - w) / 2;
      const y = r.bottom - h;
      P.show({ frame: { x, y, width: w, height: h }, items: latest.current.cells, dark: dark(), fade })
        .then(({ shown: ok }) => {
          if (gone) return;
          asked = false;
          // Something covered the screen while the bar was on its way: it goes again at once.
          // (A "hide" sent meanwhile is already behind this show in the app's queue.)
          if (!want || barCovered()) return drop();
          shown = ok;
          sentFade = fade;
          html.classList.toggle(CLASS, ok);
        })
        .catch(() => {
          asked = false;
          drop();
        });
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    sync.current = soon;

    const onFade = (e: Event) => {
      const d = (e as CustomEvent<{ p: number; glide: boolean }>).detail;
      fade = d.p;
      if (!shown || !P) return;
      // Every frame of a finger's scroll goes over the bridge; tiny steps are skipped.
      if (!d.glide && Math.abs(fade - sentFade) < 0.02 && fade !== 0 && fade !== 1) return;
      sentFade = fade;
      P.fade({ p: fade, glide: d.glide }).catch(() => {});
    };

    const mo = new MutationObserver(soon);
    let tick = 0;
    let unwatch: (() => void) | null = null;
    load().then(async (got) => {
      if (gone || !got) return;
      P = got.P;
      const l = await P.addListener("tap", ({ index }) => latest.current.tap(index)).catch(() => null);
      if (gone) {
        l?.remove();
        return;
      }
      remove = l ? l.remove : null;
      bar?.addEventListener("tabbar-fade", onFade);
      // A layer over the screen: the bar goes in the same moment, not at the next frame.
      unwatch = watchBarCover((covered) => (covered ? drop() : soon()));
      // Anything that opens over the page: classes on <html>, nodes added to <body>, the bar itself.
      mo.observe(html, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
      mo.observe(document.body, { childList: true, attributes: true, attributeFilter: ["class", "style"] });
      window.addEventListener("resize", soon);
      window.visualViewport?.addEventListener("resize", soon);
      // A layer can also appear deeper in the page; a slow look catches it.
      tick = window.setInterval(soon, 700);
      check();
    });

    return () => {
      gone = true;
      sync.current = () => {};
      if (frame) cancelAnimationFrame(frame);
      window.clearInterval(tick);
      unwatch?.();
      mo.disconnect();
      window.removeEventListener("resize", soon);
      window.visualViewport?.removeEventListener("resize", soon);
      bar?.removeEventListener("tabbar-fade", onFade);
      remove?.().catch(() => {});
      html.classList.remove(CLASS);
      P?.hide().catch(() => {});
    };
  }, [enabled, track]);

  // New tab, new badge, new picture: the native bar follows at the next frame.
  useEffect(() => {
    sync.current();
  }, [key]);
}
