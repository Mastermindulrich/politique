"use client";

import { useEffect, useRef } from "react";

/**
 * What "back" closes before it leaves the screen, newest last.
 *
 * Android has one back gesture for everything, and the app answers it (edge-back.tsx,
 * window.PolitiqueBack): the layer on top closes first, then the screen goes back. A sheet or the
 * photo viewer is a step in the browser's history (useOverlayHistory, components/ui/sheet.tsx) and
 * closes when the history moves back; the full-screen call or the stories are not, and say here how
 * they step back. Both kinds are kept in one list, so whichever opened last answers.
 */
type Layer = { step: (() => boolean) | null };
const layers: Layer[] = [];
const watchers = new Set<() => void>();

function changed() {
  watchers.forEach((w) => w());
}

/** A layer that is a history step (`step` null) or one with its own way back. Returns its removal. */
export function pushBackLayer(step: (() => boolean) | null) {
  const me: Layer = { step };
  layers.push(me);
  changed();
  return () => {
    const at = layers.lastIndexOf(me);
    if (at >= 0) layers.splice(at, 1);
    changed();
  };
}

export const backLayers = () => layers.length;

/** Told each time a layer opens or closes. */
export function watchBackLayers(fn: () => void) {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

/** Closes the layer on top. False: nothing is open, back belongs to the screen. */
export function closeTopLayer(): boolean {
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (!l.step) {
      history.back();
      return true;
    }
    try {
      if (l.step()) return true;
    } catch {}
  }
  return false;
}

/** While `active`, back does `step` instead of leaving the screen (return false to let it pass). */
export function useBack(active: boolean, step: () => boolean) {
  const ref = useRef(step);
  ref.current = step;
  useEffect(() => {
    if (!active) return;
    return pushBackLayer(() => ref.current());
  }, [active]);
}
