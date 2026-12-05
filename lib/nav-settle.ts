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
 * The cure is to ask the router for the same address again. It costs no request when the answer
 * is in the router's memory (see warmRoute), and it makes React draw what it has. `again` is
 * called right after the server's answer for `href` has fully arrived, and at a few later moments
 * in case that was missed; while the server is simply slow, asking again changes nothing. The
 * caller stops the watch (the function returned) once the screen is there.
 */
export function whenAnswered(href: string, again: () => void): () => void {
  const timers = [1500, 3200, 6000].map((ms) => window.setTimeout(again, ms));
  let seen: PerformanceObserver | null = null;
  try {
    const want = new URL(href, window.location.href);
    want.searchParams.delete("_rsc");
    seen = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const got = new URL(e.name);
        if (got.pathname !== want.pathname || !got.searchParams.has("_rsc")) continue;
        got.searchParams.delete("_rsc");
        if (got.search === want.search) timers.push(window.setTimeout(again, 120), window.setTimeout(again, 500));
      }
    });
    seen.observe({ type: "resource" });
  } catch {}
  return () => {
    timers.forEach((t) => window.clearTimeout(t));
    seen?.disconnect();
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
      warmRoute(router, href);
      const mine = { href, stop: () => {} };
      mine.stop = whenAnswered(href, () => {
        if (watch.current === mine) router.replace(href, { scroll: false });
      });
      watch.current = mine;
      router.replace(href, { scroll: false });
    },
    [router, done],
  );
}
