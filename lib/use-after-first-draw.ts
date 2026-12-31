"use client";

import { startTransition, useEffect, useState, useSyncExternalStore } from "react";
import { cameBack } from "./nav-settle";

const never = () => () => {};

/**
 * For the parts of a screen that are below what a phone shows on arrival. A screen opened by a tap
 * is drawn without them (false), and they follow right behind it (true), as X does with its feeds:
 * building everything before showing anything made a slow phone wait up to 0.3 s after the tap.
 * True from the start for a page the server has just sent, which is already whole; after a step
 * back, because the browser puts the member's place back and needs the full height for it; and
 * when `now` says that all of it is needed at once.
 */
export function useAfterFirstDraw(now = false): boolean {
  const byTap = useSyncExternalStore(never, () => true, () => false);
  const [drawn, setDrawn] = useState(() => now || !byTap || cameBack());
  useEffect(() => {
    if (drawn) return;
    const timer = setTimeout(() => startTransition(() => setDrawn(true)), 60);
    return () => clearTimeout(timer);
  }, [drawn]);
  return drawn;
}
