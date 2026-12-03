"use client";

/**
 * A message started and not sent stays with its conversation: leave the screen, close the app,
 * come back tomorrow, and the words are still in the box. Drafts live on this phone only. They
 * are never sent anywhere, so an unfinished message is never seen by anyone else.
 */

const KEY = "dm-drafts";
const MAX = 60;
/** A draft nobody came back to is forgotten after a month. */
const KEEP_MS = 30 * 24 * 3600 * 1000;

export type Draft = { text: string; at: number };
type Store = Record<string, Draft>;

/** Tells the open screens that a draft changed (localStorage only tells the other tabs). */
export const DRAFTS_EVENT = "dm-drafts-change";

function read(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Store;
    if (!parsed || typeof parsed !== "object") return {};
    const cutoff = Date.now() - KEEP_MS;
    const kept: Store = {};
    for (const [id, d] of Object.entries(parsed)) {
      if (d && typeof d.text === "string" && d.text.trim() && typeof d.at === "number" && d.at > cutoff) kept[id] = d;
    }
    return kept;
  } catch {
    return {};
  }
}

function write(store: Store) {
  try {
    // Keep the most recent ones if this phone has a great many conversations.
    const entries = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {}
  try {
    window.dispatchEvent(new Event(DRAFTS_EVENT));
  } catch {}
}

export function allDrafts(): Store {
  if (typeof window === "undefined") return {};
  return read();
}

export function getDraft(conversationId: string): string {
  return read()[conversationId]?.text ?? "";
}

export function setDraft(conversationId: string, text: string) {
  if (typeof window === "undefined") return;
  const store = read();
  if (text.trim()) store[conversationId] = { text, at: Date.now() };
  else delete store[conversationId];
  write(store);
}

export function clearDraft(conversationId: string) {
  setDraft(conversationId, "");
}
