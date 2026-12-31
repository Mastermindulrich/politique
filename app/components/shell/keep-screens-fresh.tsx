"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { isOld, keepShown, keepWarm, refreshQuietly, startFreshScreens, watchStuckTaps } from "@/lib/fresh-screens";
import { mendCutScreens } from "@/lib/cut-answers";
import { longMemory } from "@/lib/screen-memory";

// Before anything is asked from the server, so that the age of every copy is known.
startFreshScreens();

let watching = false;

/** Away at least this long, the screen in place is asked again when the phone comes back. */
const AWAY = 30_000;

/**
 * Every screen opens at once from the phone's memory (lib/fresh-screens.ts); this asks for its
 * latest content behind it, once it is shown and the member is not in the middle of a gesture.
 * It also keeps the main tabs fetched ahead (`tabs`), including after the router forgot them.
 */
export function KeepScreensFresh({ tabs }: { tabs: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    const key = pathname + (search ? `?${search}` : "");
    let stop: (() => void) | null = null;
    if (longMemory(pathname) && isOld(key)) stop = refreshQuietly(router, key);
    else if (search && longMemory(pathname)) stop = keepShown(router, key);
    let hiddenAt = 0;
    const onShow = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      if (!longMemory(pathname) || !isOld(key) || (away < AWAY && !/^\/messages$/.test(pathname))) return;
      stop?.();
      stop = refreshQuietly(router, key, 150);
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stop?.();
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [pathname, search, router]);

  useEffect(() => {
    if (watching) return;
    watching = true;
    watchStuckTaps(router);
    mendCutScreens(router);
  }, [router]);

  const list = tabs.join(" ");
  useEffect(() => {
    const hrefs = list.split(" ").filter((h) => h && h !== window.location.pathname);
    const id = window.setInterval(() => keepWarm(router, hrefs), 1_500);
    return () => window.clearInterval(id);
  }, [router, list, pathname]);

  return null;
}
