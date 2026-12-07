"use client";

/**
 * A post or a reply started and not published stays on this phone: close the sheet, pull to
 * refresh, leave the app, and the words are back when the box opens again. One draft per place
 * (a new post, a reply to a given post, a quote of a given post). Never sent anywhere.
 */

const KEY = "post-drafts";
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
    if (text.trim()) store[key] = { text, at: Date.now() };
    else delete store[key];
    const entries = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
}
