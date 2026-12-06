"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Keeps the Live tab current while it is on screen: a live that starts appears, one that ends
 * leaves, without pulling to refresh. Asks again every `ms` and when the page comes back.
 */
export function AutoRefresh({ ms = 15_000 }: { ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && router.refresh();
    const id = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router, ms]);
  return null;
}
