"use client";

import { getCurrentAppRouterState } from "next/dist/client/components/app-router-instance";
import type { useRouter } from "next/navigation";
import { backLayers } from "./back";
import { hrefKey, inFlight, justTouched, lastAnswerBroken, onScreenAsked, onScreenBroken, onScreenLanded, onServerAction, quietNow, warmRoute, whenLanded } from "./nav-settle";
import { longMemory, oldAfter } from "./screen-memory";

/**
 * Screens open from the phone's memory, then catch up with the server without a sound.
 *
 * This is how X, WhatsApp and GitHub Issues feel instant: a tap never waits for the network when
 * the phone has already seen the screen. The copy in memory is drawn in the same instant, and if it
 * is more than a few seconds old it is asked again from the server behind it, and what changed
 * slides into place. Before (until 2026-12-27) the router forgot every screen after 30 seconds, so
 * most taps froze the screen in place for the length of a round trip to the server.
 *
 * Three rules keep the longer memory (next.config.js, staleTimes) safe:
 *  1. only the screens listed in lib/screen-memory.ts are shown from an old copy; any other one keeps its grey
 *     outline for an instant opening, and asks the server for its content as before;
 *  2. an answer that failed (no network, a server error) is forgotten at once, never replayed;
 *  3. after anything the member did (a post, a follow, a setting), every copy taken before counts
 *     as old, whatever its age.
 * The router empties its whole memory by itself after router.refresh() and after an action that
 * revalidates a page; the bar's tabs are then fetched ahead again (`keepWarm`).
 */

type Router = ReturnType<typeof useRouter>;
type Entry = {
  data: Promise<{ flightData?: unknown }>;
  kind: string;
  prefetchTime: number;
  lastUsedTime: number | null;
  url: URL;
};

/** How long the other screens' content is reused: what the router did for every screen before. */
const SHORT = 30_000;

/** When each screen's content was last asked from the server. */
const askedAt = new Map<string, number>();
/** The member did something at this moment: copies asked before it are old. */
let actedAt = 0;

export function isOld(key: string, now = Date.now()): boolean {
  const at = askedAt.get(key);
  if (at === undefined) return true;
  return at <= actedAt || now - at > oldAfter(key.split("?")[0]);
}

function memory(): Map<string, Entry> | null {
  return (getCurrentAppRouterState()?.prefetchCache as unknown as Map<string, Entry> | undefined) ?? null;
}

const looked = new WeakSet<Promise<unknown>>();

/** Rule 2: the router keeps a failed answer like any other, and would replay it. */
function dropFailures() {
  const m = memory();
  if (!m) return;
  for (const [key, e] of m) {
    if (looked.has(e.data)) continue;
    looked.add(e.data);
    const drop = () => {
      const now = memory();
      if (now?.get(key)?.data === e.data) now.delete(key);
    };
    e.data.then((r) => {
      if (typeof r?.flightData === "string") drop();
    }, drop);
  }
}

/** Rule 2 again: the page answered, but with a failed read inside it (its error screen). */
function dropBroken(key: string) {
  const m = memory();
  if (!m) return;
  for (const [k, e] of m) if (hrefKey(e.url.href) === key) m.delete(k);
  askedAt.delete(key);
}

/** Rule 1: before each tap, the copies that must not be shown any more are marked as such. */
function ageShortOnes(now = Date.now()) {
  const m = memory();
  if (!m) return;
  for (const [key, e] of m) {
    if (longMemory(e.url.pathname)) continue;
    const used = e.lastUsedTime;
    if (used === null ? e.kind === "full" && now - e.prefetchTime > SHORT : now - used > SHORT) {
      // Never shown yet: simply forgotten. Shown before: only its outline is used again, and its
      // content is asked from the server ("stale", in the router's words).
      if (used === null) m.delete(key);
      else {
        e.kind = "auto";
        e.prefetchTime = now;
        e.lastUsedTime = 1;
      }
    }
  }
}

let started = false;
export function startFreshScreens() {
  if (started || typeof window === "undefined") return;
  started = true;
  askedAt.set(hrefKey(window.location.href), Date.now() - Math.round(performance.now()));
  onScreenAsked((key, whole) => {
    if (whole) askedAt.set(key, Date.now());
    // The router files the answer a moment after it asks for it.
    window.setTimeout(dropFailures, 0);
  });
  onScreenBroken(dropBroken);
  onServerAction(() => {
    // Not the calls the page makes by itself: only what follows a tap changes what was shown.
    if (justTouched()) actedAt = Date.now();
  });
  window.addEventListener("click", () => ageShortOnes(), true);
}

/**
 * A tap that did nothing: the router has the next screen, everything for it has arrived, and React
 * never draws it (the lost wake-up told in lib/nav-settle.ts). Any link that keeps the page in
 * place while the next one loads can meet it: a district on Découvertes did, every time, on a slow
 * network. Asking the router for the same address again draws it at once from memory. This watches
 * every change of screen; the few places that already watch their own are not disturbed.
 */
export function watchStuckTaps(router: Router): void {
  const tries = new Map<string, number>();
  const check = () => {
    const state = getCurrentAppRouterState();
    if (!state) return;
    const to = hrefKey(state.canonicalUrl);
    if (to === hrefKey(window.location.href)) return tries.clear();
    if (inFlight(to) || (tries.get(to) ?? 0) >= 3) return;
    tries.set(to, (tries.get(to) ?? 0) + 1);
    warmRoute(router, state.canonicalUrl);
    if (state.pushRef.pendingPush) router.push(state.canonicalUrl);
    else router.replace(state.canonicalUrl, { scroll: false });
  };
  onScreenLanded(() => {
    for (const ms of [160, 700, 2000]) window.setTimeout(check, ms);
  });
  // A filter or a tab of the same page: asked whole before the router does, so that the second
  // asking above finds the answer in memory (the router files its own under the address without
  // the filter, and would fetch it again).
  window.addEventListener(
    "click",
    (e) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (a.origin === window.location.origin && a.pathname === window.location.pathname && a.search && a.search !== window.location.search) warmRoute(router, a.pathname + a.search);
    },
    true,
  );
}

/** The refresh under way was not asked for by the member: lists keep their place and their order. */
let quietUntil = 0;
export const refreshedQuietly = (): boolean => Date.now() < quietUntil;

/** Nothing the member is in the middle of would be disturbed, and the router has nothing pending. */
function calm(key: string): boolean {
  if (document.visibilityState !== "visible" || navigator.onLine === false) return false;
  if (window.location.hash || backLayers() > 0 || document.documentElement.classList.contains("overlay-open")) return false;
  const state = getCurrentAppRouterState();
  return Boolean(state) && hrefKey(window.location.href) === key && hrefKey(state!.canonicalUrl) === key && quietNow();
}

/**
 * Asks the screen in place from the server again and swaps the new content in, without touching the
 * other screens in memory (router.refresh() forgets them all, and the way back with them). Returns
 * a way to call it off. Nothing happens if the member leaves the screen meanwhile.
 */
export function refreshQuietly(router: Router, key: string, wait = 350): () => void {
  let stopped = false;
  let timer = 0;
  let tries = 0;
  const later = (ms: number, run: () => void) => {
    timer = window.setTimeout(() => !stopped && run(), ms);
  };
  const begin = () => {
    if (!calm(key)) {
      if (tries++ < 30) later(400, begin);
      return;
    }
    const m = memory();
    if (!m) return;
    const held: [string, Entry][] = [];
    for (const [k, e] of m) {
      if (hrefKey(e.url.href) === key) held.push([k, e]);
    }
    held.forEach(([k]) => m.delete(k));
    const back = () => {
      const now = memory();
      if (now === m) held.forEach(([k, e]) => !m.has(k) && m.set(k, e));
    };
    warmRoute(router, key);
    let mine: Entry | undefined;
    for (const e of m.values()) if (hrefKey(e.url.href) === key) mine = e;
    if (!mine) return back();
    const asked = mine;
    const giveUp = () => {
      for (const [k, e] of m) if (e === asked) m.delete(k);
      back();
    };
    asked.data.then((r) => {
      if (typeof r?.flightData === "string") {
        giveUp();
        askedAt.delete(key);
        return;
      }
      whenLanded(key, () => {
        // A screen in place is never replaced by an error screen: it stays, and is asked again later.
        if (lastAnswerBroken(key)) return back();
        let waits = 0;
        const swap = () => {
          if (stopped) return;
          if (!calm(key)) {
            if (waits++ < 40) later(250, swap);
            return;
          }
          quietUntil = Date.now() + 4_000;
          router.replace(key, { scroll: false });
        };
        swap();
      });
    }, giveUp);
  };
  later(wait, begin);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}

/**
 * An address with a filter (a commune, a tab, a search): the router draws it but does not file its
 * content, so every visit would ask the server again. Once shown, it is asked whole, once, and the
 * next visit opens from memory like any other screen.
 */
export function keepShown(router: Router, key: string): () => void {
  let tries = 0;
  let timer = 0;
  const look = () => {
    const m = memory();
    if (!m) return;
    for (const e of m.values()) if (e.kind !== "auto" && hrefKey(e.url.href) === key) return;
    if (calm(key) && !inFlight(key)) warmRoute(router, key);
    else if (tries++ < 20) timer = window.setTimeout(look, 500);
  };
  timer = window.setTimeout(look, 900);
  return () => window.clearTimeout(timer);
}

/** Screens fetched whole ahead of the tap that are not in memory (any more) are fetched again. */
export function keepWarm(router: Router, hrefs: string[]) {
  const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData || document.visibilityState !== "visible" || navigator.onLine === false || !quietNow()) return;
  const m = memory();
  if (!m) return;
  const have = new Set(Array.from(m.values(), (e) => (e.kind === "auto" && e.lastUsedTime === null ? "" : hrefKey(e.url.href))));
  for (const href of hrefs) {
    const key = hrefKey(href);
    if (have.has(key)) continue;
    warmRoute(router, href);
    // One at a time: the next one goes on the next round, and a slow network is never crowded.
    return;
  }
}
