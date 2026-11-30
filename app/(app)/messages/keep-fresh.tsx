"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * The browser keeps visited pages for 30 s (next.config.js), so coming back from a conversation
 * could show this list as it was before: old last messages, read conversations still unread.
 * When the copy on screen is one already shown before (same render stamp), or the app comes
 * back to the foreground, ask the server for the list again. Comparing stamps, not clocks,
 * keeps a phone whose clock is off from refreshing in a loop.
 */
const shown = new Set<number>();

export function KeepFresh({ renderedAt }: { renderedAt: number }) {
  const router = useRouter();
  useEffect(() => {
    if (shown.has(renderedAt)) router.refresh();
    else shown.add(renderedAt);
    const onShow = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onShow);
    };
  }, [renderedAt, router]);
  return null;
}
