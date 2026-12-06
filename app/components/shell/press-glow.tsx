"use client";

import { useEffect } from "react";

/**
 * Tells the pressed-row glow (`.tap-row` / `.press` in globals.css) where the finger landed, so the
 * light blooms from under the finger instead of from the middle of the row. One passive listener
 * for the whole app; it only writes two CSS variables on the row that was pressed.
 */
export function PressGlow() {
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.(".tap-row, .press") as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      el.style.setProperty("--press-x", `${Math.round(((e.clientX - r.left) / r.width) * 100)}%`);
      el.style.setProperty("--press-y", `${Math.round(((e.clientY - r.top) / r.height) * 100)}%`);
    };
    document.addEventListener("pointerdown", onDown, { passive: true, capture: true });
    return () => document.removeEventListener("pointerdown", onDown, { capture: true });
  }, []);
  return null;
}
