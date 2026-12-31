"use client";

import { getCurrentAppRouterState } from "next/dist/client/components/app-router-instance";
import type { useRouter } from "next/navigation";
import { guardBody } from "./cut-body";
import { hrefKey, inFlight } from "./nav-settle";
import { refreshQuietly } from "./fresh-screens";

/**
 * A screen's answer cut half way by the network (a lift, a bus between two masts, 3G letting go).
 *
 * The server sends a screen in pieces, and what has arrived is drawn at once. When the rest never
 * comes, the framework throws "Connection closed" (vercel/next.js #97337): in the best case the
 * page's error screen, in the worst (the piece missing was the page's title, drawn above every
 * error screen of the app) the whole app replaced by a bare "Oups" that stayed for ever.
 *
 * Here a cut answer is never handed over as an error. To the page, the missing pieces are still on
 * their way: their grey outline stays, what arrived can be read, and the screen is asked again
 * behind it, waiting longer each time, or as soon as the phone is back online. This is what the
 * feeds of X or Instagram do, and what later versions of the framework allow
 * ("allowPartialStream"). Only when every try has failed does the error screen show.
 */

type Router = ReturnType<typeof useRouter>;

export const WAITS = [300, 2000, 5000, 12_000, 25_000];
/** The router has stopped waiting for this answer, or never will: say so after this long. */
const UNUSED_AFTER = 4000;

let router: Router | null = null;
export const mendCutScreens = (r: Router) => void (router = r);

/** The screen being mended: how often it was asked again, and how to give up on what is held. */
let mending: { key: string; n: number; fails: (() => void)[]; timer: number } | null = null;

/** Looks, a little later, whether the screen is complete; if not, it is asked once more. */
function lookLater(key: string, ms: number) {
  if (mending?.key !== key) return;
  window.clearTimeout(mending.timer);
  mending.timer = window.setTimeout(() => {
    if (mending?.key !== key) return;
    if (shown() !== key) mending = null;
    else if (inFlight(key)) lookLater(key, 1000);
    // Everything arrived and the outline is still there: the wake-up React can lose
    // (lib/nav-settle.ts) would leave it for ever.
    else if (outlined()) next(key);
    else mending = null;
  }, ms);
}

/** One more try, or the error screen when there were enough. */
function next(key: string) {
  if (!mending) return;
  const wait = WAITS[mending.n++];
  if (wait !== undefined) return askAgain(key, wait);
  const { fails } = mending;
  mending = null;
  fails.forEach((fail) => fail());
}

const shown = (): string => {
  const state = getCurrentAppRouterState();
  return hrefKey(state?.canonicalUrl ?? window.location.href);
};

/** A grey outline is on screen: something the member is looking at has not arrived. */
const outlined = (): boolean =>
  [...document.querySelectorAll('[aria-busy="true"], .skeleton')].some((e) => !e.closest(".tab-shots, .edge-layer") && e.getClientRects().length > 0);

/** Asks the screen again after `ms`, or when the phone is back online and in someone's hands. */
function askAgain(key: string, ms: number) {
  const go = () => {
    if (shown() !== key || !router) return;
    if (navigator.onLine === false || document.visibilityState !== "visible") {
      const later = () => {
        if (navigator.onLine === false || document.visibilityState !== "visible") return;
        window.removeEventListener("online", later);
        document.removeEventListener("visibilitychange", later);
        go();
      };
      window.addEventListener("online", later);
      document.addEventListener("visibilitychange", later);
      return;
    }
    // Nothing visible is missing (a title, a refresh made behind the screen): nothing may move.
    if (outlined()) router.refresh();
    else refreshQuietly(router, key);
    lookLater(key, 6000);
  };
  // Uneven on purpose: everyone on the same mast loses it, and finds it again, at the same moment.
  window.setTimeout(go, ms * (1 + Math.random() * 0.3));
}

function cut(key: string, fail: () => void) {
  const started = Date.now();
  const look = () => {
    if (shown() !== key) {
      // Fetched ahead and not opened (it is already out of the memory), or left meanwhile.
      if (Date.now() - started < UNUSED_AFTER) window.setTimeout(look, 200);
      else fail();
      return;
    }
    if (mending) window.clearTimeout(mending.timer);
    if (mending?.key !== key) mending = { key, n: 0, fails: [], timer: 0 };
    mending.fails.push(fail);
    next(key);
  };
  window.setTimeout(look, 150);
}

/** Puts the guard on an answer. Only `body` is read by the router, once. */
export function guardAnswer(key: string, res: Response): void {
  const body = res.body;
  if (!body || !(res.headers.get("content-type") ?? "").startsWith("text/x-component")) return;
  Object.defineProperty(res, "body", { value: guardBody(body, (fail) => cut(key, fail), () => lookLater(key, 1500)), configurable: true });
}
