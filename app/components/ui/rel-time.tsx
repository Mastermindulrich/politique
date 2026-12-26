"use client";

import { useSyncExternalStore } from "react";
import { timeAgo } from "@/lib/i18n";
import type { Lang } from "@/lib/content";

/*
 * Times that depend on "now" or on the viewer's time zone ("3 min", "17 déc. à 19:04") cannot
 * match between the server render and hydration: a post can cross the minute mark in between, and
 * the server runs in UTC while the reader may be in Toronto. That mismatch is React error #418,
 * which throws away the server HTML and redraws the whole page. So these elements say
 * suppressHydrationWarning, and right after hydration they redraw with the reader's clock and zone.
 * The key flips from "s" to "c" at that moment: React keeps the server's text on a suppressed
 * mismatch and would not patch it when the client text is unchanged, so the element is remade.
 * One shared 30 s timer (only while such a time is on screen) also keeps "à l'instant" / "3 min"
 * true in a feed left open, as X does.
 */
let now = 0;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
const tick = () => {
  now = Date.now();
  subs.forEach((f) => f());
};
function subscribe(f: () => void) {
  subs.add(f);
  if (!timer) {
    // The first time on screen after hydration (or after a quiet spell) reads the clock at once.
    queueMicrotask(tick);
    timer = setInterval(tick, 30_000);
  }
  return () => {
    subs.delete(f);
    if (!subs.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}
/** 0 during the server render and hydration (use the clock as is, mismatch allowed), then the shared tick. */
export function useNowTick() {
  return useSyncExternalStore(subscribe, () => now, () => 0);
}

const never = () => () => {};
/**
 * The zone to write clock times in: UTC (Abidjan's own time) in the server's page and while React
 * takes it over, so both write the same words; then `undefined`, the reader's own zone. For lists
 * whose layout depends on the day (a conversation's date separators), where hiding the warning on
 * one element is not enough.
 */
export function useReaderZone(): "UTC" | undefined {
  return useSyncExternalStore(never, () => undefined, () => "UTC" as const);
}

const full = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "long", timeStyle: "short" });

export function RelTime({ iso, lang }: { iso: string; lang: Lang }) {
  const t = useNowTick();
  return (
    // The hover title (full date, reader's zone) is only added once the reader's clock is known.
    <time key={t ? "c" : "s"} dateTime={iso} title={t ? full(iso, lang) : undefined} suppressHydrationWarning>
      {timeAgo(iso, lang, t || Date.now())}
    </time>
  );
}

/** Full date and time in the reader's own zone ("17 décembre 2026 à 19:04"). */
export function FullTime({ iso, lang }: { iso: string; lang: Lang }) {
  const t = useNowTick();
  return (
    <time key={t ? "c" : "s"} dateTime={iso} suppressHydrationWarning>
      {full(iso, lang)}
    </time>
  );
}
