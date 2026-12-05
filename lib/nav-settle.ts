"use client";

import { useRouter } from "next/navigation";
import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { useCallback, useEffect, useRef } from "react";

type Router = ReturnType<typeof useRouter>;

/** Fetch a whole screen ahead of the tap, and keep the answer in the router's memory (30 s). */
export function warmRoute(router: Router, href: string) {
  try {
    router.prefetch(href, { kind: PrefetchKind.FULL });
  } catch {}
}

/* ------------------------------------------------------------------ *
 * What is on its way to and from the server
 * ------------------------------------------------------------------ */

/** Screens asked from the server and not fully answered yet: address without `_rsc`, start times. */
const flying = new Map<string, number[]>();
/** Server actions (a like, a view count, a save) the server has not answered yet. */
let actions = 0;
const idle = new Set<() => void>();
const answered = new Map<string, Set<() => void>>();
/** A request that never reports its end (cut off in mid-air) stops counting after this long. */
const FLIGHT_MAX = 12_000;

function keyOf(input: string): string | null {
  try {
    const u = new URL(input, window.location.href);
    if (u.origin !== window.location.origin || !u.searchParams.has("_rsc")) return null;
    u.searchParams.delete("_rsc");
    return u.pathname + u.search;
  } catch {
    return null;
  }
}

const hrefKey = (href: string) => {
  const u = new URL(href, window.location.href);
  u.searchParams.delete("_rsc");
  return u.pathname + u.search;
};

function land(key: string) {
  const list = flying.get(key);
  if (list?.length) list.shift();
  if (list && !list.length) flying.delete(key);
}

/** True while a request for this screen is still in the air. */
function busy(key: string): boolean {
  const list = flying.get(key);
  if (!list) return false;
  const now = performance.now();
  while (list.length && now - list[0] > FLIGHT_MAX) list.shift();
  if (!list.length) flying.delete(key);
  return list.length > 0;
}

function isAction(init?: RequestInit): boolean {
  if (!init || String(init.method ?? "GET").toUpperCase() !== "POST" || !init.headers) return false;
  const h = init.headers;
  if (h instanceof Headers) return h.has("next-action");
  if (Array.isArray(h)) return h.some(([k]) => k.toLowerCase() === "next-action");
  return Object.keys(h).some((k) => k.toLowerCase() === "next-action");
}

/**
 * Listens, once for the whole page, to what the router sends and receives. The router does not say
 * when a screen it asked for has fully arrived, nor whether an action is still out, and both are
 * needed below. A request's start is seen as it leaves (fetch), its end when the phone reports the
 * whole answer received (resource timing).
 */
let hooked = false;
function hook() {
  if (hooked || typeof window === "undefined") return;
  hooked = true;
  const plain = window.fetch;
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const sent = plain.call(this ?? window, input, init);
    try {
      if (isAction(init)) {
        actions++;
        const done = () => {
          // The router is done with an action a moment after its answer has begun to arrive.
          window.setTimeout(() => {
            actions = Math.max(0, actions - 1);
            if (!actions) for (const run of Array.from(idle)) run();
          }, 40);
        };
        sent.then(done, done);
      } else {
        const key = keyOf(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
        if (key) {
          flying.set(key, [...(flying.get(key) ?? []), performance.now()]);
          // Never left, or cut before any answer: there will be no report of its end.
          sent.catch(() => land(key));
        }
      }
    } catch {}
    return sent;
  } as typeof window.fetch;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const key = keyOf(e.name);
        if (!key) continue;
        land(key);
        answered.get(key)?.forEach((run) => run());
      }
    }).observe({ type: "resource" });
  } catch {}
}
hook();

/**
 * Runs `run` once no server action is out, or after `patience` ms at most. A change of screen must
 * not start while an action is waiting for its answer: the router then throws the action's result
 * away, and makes up for it by loading the new screen a second time from scratch, emptying its
 * memory of screens fetched ahead as it does. The view count a feed sends a second and a half
 * after it opens is such an action, so this is not a rare meeting. Returns a way to call it off.
 */
export function afterActions(run: () => void, patience = 1200): () => void {
  hook();
  if (!actions) {
    run();
    return () => {};
  }
  let timer = 0;
  const go = () => {
    window.clearTimeout(timer);
    idle.delete(go);
    run();
  };
  idle.add(go);
  timer = window.setTimeout(go, patience);
  return () => {
    window.clearTimeout(timer);
    idle.delete(go);
  };
}

/**
 * Makes sure a change of screen that has all it needs does land.
 *
 * The React inside Next 15.5 can lose a wake-up: when a piece of the next screen arrives at the
 * very moment React is drawing it, the "it is here" signal is dropped (pingSuspendedRoot during
 * the render phase), and the change then waits for ever with everything already on the phone. It
 * happens where the screen in place is kept while the next one loads: a tab of the same page, a
 * search, a filter. Seen 5 times out of 6 on a test page with a slow server, where it showed as a
 * tap that did nothing and worked the second time.
 *
 * The cure is to ask the router for the same address again, which makes React draw what it has.
 * `again` is called when that is worth doing: right after everything asked from the server for
 * `href` has fully arrived, and at a few later moments in case that was missed. It should warm the
 * route and then replace (see warmRoute), so that the router answers from its memory.
 *
 * Two limits keep the cure from being worse than the illness. It never asks while a request for
 * that screen is still in the air: asking then would start the change over, on a newer request,
 * and the screen would arrive later, not sooner. And it asks three times at most. Without them, a
 * change that met a server action (see afterActions) went round in circles: each answer set off
 * two more requests, 66 of them in five seconds on the test page, and the tab never opened.
 *
 * The caller stops the watch (the function returned) once the screen is there.
 */
export function whenAnswered(href: string, again: () => void): () => void {
  hook();
  const key = hrefKey(href);
  let tries = 0;
  let stopped = false;
  const timers: number[] = [];
  const check = () => {
    if (stopped || tries >= 3 || busy(key)) return;
    tries++;
    again();
  };
  const onAnswer = () => {
    timers.push(window.setTimeout(check, 120), window.setTimeout(check, 500));
  };
  const set = answered.get(key) ?? new Set();
  set.add(onAnswer);
  answered.set(key, set);
  for (const ms of [1500, 3200, 6000]) timers.push(window.setTimeout(check, ms));
  return () => {
    stopped = true;
    timers.forEach((t) => window.clearTimeout(t));
    set.delete(onAnswer);
    if (!set.size && answered.get(key) === set) answered.delete(key);
  };
}

/**
 * router.replace for a change that keeps the screen in place while the next one loads (a search,
 * a filter), protected against the lost wake-up described above. `landed` is any value that
 * changes when the new screen is drawn, typically what the server sent back for the address.
 */
export function useSettledReplace(landed: unknown) {
  const router = useRouter();
  const watch = useRef<{ href: string; stop: () => void } | null>(null);
  const done = useCallback(() => {
    watch.current?.stop();
    watch.current = null;
  }, []);
  useEffect(() => done, [landed, done]);
  return useCallback(
    (href: string) => {
      done();
      const mine = { href, stop: () => {} };
      const open = () => {
        if (watch.current !== mine) return;
        warmRoute(router, href);
        router.replace(href, { scroll: false });
      };
      watch.current = mine;
      const unwatch = whenAnswered(href, open);
      const unhold = afterActions(open);
      mine.stop = () => {
        unwatch();
        unhold();
      };
    },
    [router, done],
  );
}
