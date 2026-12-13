"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * Keeps a draft as it is typed, a moment after the last key, without losing the last words.
 *
 * A plain timer forgets what was typed in its final fraction of a second when the person leaves
 * right away (swipes back, taps another tab, puts the app away): the timer is cancelled with the
 * screen. Here whatever is still waiting is written at once when the screen goes away, when the
 * page is hidden or left, and when the place the draft belongs to changes.
 */
export function useDraftSaver(
  key: string,
  value: string,
  save: (key: string, value: string) => void,
  /** Read when the value changes: false while nothing should be kept (draft not restored yet, editing). */
  canSave: () => boolean,
  delayMs = 200,
) {
  const pending = useRef<{ key: string; value: string } | null>(null);
  const saveRef = useRef(save);
  saveRef.current = save;
  const canSaveRef = useRef(canSave);
  canSaveRef.current = canSave;

  const flush = useCallback(() => {
    const p = pending.current;
    pending.current = null;
    if (p) saveRef.current(p.key, p.value);
  }, []);

  useEffect(() => {
    if (!canSaveRef.current()) return;
    // A draft still waiting for another place is written before this one starts.
    if (pending.current && pending.current.key !== key) flush();
    pending.current = { key, value };
    const id = window.setTimeout(flush, delayMs);
    return () => window.clearTimeout(id);
  }, [key, value, delayMs, flush]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [flush]);

  /** Forgets what is waiting: the words were just sent, so they must not come back as a draft. */
  const discard = useCallback(() => {
    pending.current = null;
  }, []);

  return { flush, discard };
}
