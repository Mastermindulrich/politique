"use client";

/**
 * A post or a reply started and not published stays on this phone: close the sheet, pull to
 * refresh, leave the app, and the words are back when the box opens again. One draft per place
 * (a new post, a reply to a given post, a quote of a given post). Never sent anywhere.
 */

import { useEffect, useState } from "react";

const KEY = "post-drafts";
/** The localStorage entry, for screens listening to other tabs. */
export const POST_DRAFTS_KEY = KEY;
/** Tells the open screens that a draft changed (localStorage only tells the other tabs). */
export const POST_DRAFTS_EVENT = "post-drafts-change";
const MAX = 30;
const KEEP_MS = 14 * 24 * 3600 * 1000;

type Store = Record<string, { text: string; at: number }>;

function read(): Store {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || "{}") as Store;
    const cutoff = Date.now() - KEEP_MS;
    const kept: Store = {};
    for (const [k, d] of Object.entries(parsed ?? {})) if (d && typeof d.text === "string" && d.text.trim() && typeof d.at === "number" && d.at > cutoff) kept[k] = d;
    return kept;
  } catch {
    return {};
  }
}

export function postDraftKey(parentId?: string | null, quotedId?: string | null): string {
  return parentId ? `reply:${parentId}` : quotedId ? `quote:${quotedId}` : "post";
}

export function getPostDraft(key: string): string {
  if (typeof window === "undefined") return "";
  return read()[key]?.text ?? "";
}

export function setPostDraft(key: string, text: string) {
  if (typeof window === "undefined") return;
  try {
    const store = read();
    // The same words again (another box following this draft) change nothing and tell no one.
    if ((store[key]?.text ?? "") === (text.trim() ? text : "")) return;
    if (text.trim()) store[key] = { text, at: Date.now() };
    else delete store[key];
    const entries = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, MAX);
    const next = JSON.stringify(Object.fromEntries(entries));
    if (localStorage.getItem(KEY) === next) return;
    localStorage.setItem(KEY, next);
    window.dispatchEvent(new Event(POST_DRAFTS_EVENT));
  } catch {}
}

/**
 * Whether words wait in a box that is closed (a reply begun under a post and left): the post's
 * reply button shows it, as X does, so the person finds their unfinished reply again.
 */
export function useHasPostDraft(key: string): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    const check = () => setHas(Boolean(getPostDraft(key).trim()));
    check();
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === KEY) check();
    };
    window.addEventListener(POST_DRAFTS_EVENT, check);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(POST_DRAFTS_EVENT, check);
      window.removeEventListener("storage", onStorage);
    };
  }, [key]);
  return has;
}
