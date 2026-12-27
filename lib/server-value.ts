"use client";

import { useRef, useState } from "react";

/**
 * A value the server sent and the member can change by hand (a like, a follow, a count). The
 * member's tap shows at once; when the screen's fresh copy arrives with another value than the one
 * it was drawn with, the server's wins. Plain useState keeps the first value it saw for as long as
 * the screen is open, which is wrong now that screens open from memory and catch up afterwards.
 */
export function useServerValue<T>(value: T) {
  const [shown, setShown] = useState(value);
  const last = useRef(value);
  if (!Object.is(last.current, value)) {
    last.current = value;
    setShown(value);
  }
  return [shown, setShown] as const;
}

/**
 * What the member did in the last minutes, by thing ("like:<post>", "follow:<person>"). The same
 * post is on several screens: liked on its own page, it must be liked in the feed behind it too,
 * whose copy in memory is older than the like. The server's own answer takes over by then.
 */
const done = new Map<string, { on: boolean; at: number }>();
const REMEMBER = 5 * 60_000;

export function didNow(key: string, on: boolean) {
  done.delete(key);
  done.set(key, { on, at: Date.now() });
  if (done.size > 300) done.delete(done.keys().next().value as string);
}

/** The server's value, corrected by what the member did since that copy was probably taken. */
export function corrected(key: string, on: boolean, count = 0): { on: boolean; count: number } {
  const mine = done.get(key);
  if (!mine || Date.now() - mine.at > REMEMBER || mine.on === on) return { on, count };
  return { on: mine.on, count: Math.max(0, count + (mine.on ? 1 : -1)) };
}
