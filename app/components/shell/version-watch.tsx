"use client";

import { useEffect } from "react";
import { PAGE_BUILD, isNewer, markStale, shouldAsk } from "@/lib/site-version";

/**
 * Notices when the site was updated while this page stayed open (lib/site-version.ts): checked
 * when the phone comes back after a few minutes away, and every half hour on screen. Renders
 * nothing; after an update, the next link tapped loads its page whole.
 */
export function VersionWatch() {
  useEffect(() => {
    if (!PAGE_BUILD) return;
    let hiddenAt = 0;
    let askedAt = Date.now();
    let done = false;
    const ask = async () => {
      askedAt = Date.now();
      try {
        const r = await fetch("/api/version", { cache: "no-store" });
        if (!r.ok) return;
        const { v } = (await r.json()) as { v?: unknown };
        if (isNewer(PAGE_BUILD, v)) {
          done = true;
          markStale();
        }
      } catch {}
    };
    const onVisible = () => {
      if (done) return;
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      hiddenAt = 0;
      if (navigator.onLine !== false && shouldAsk(away, Date.now() - askedAt)) void ask();
    };
    const timer = window.setInterval(() => {
      if (!done && document.visibilityState === "visible" && navigator.onLine !== false && shouldAsk(0, Date.now() - askedAt)) void ask();
    }, 5 * 60_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, []);
  return null;
}
