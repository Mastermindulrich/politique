"use client";

import type { FeedPost } from "./types";

/**
 * What this visit has already shown: posts, people, conversations. Opening one of them draws it at
 * once from here while the rest of its screen is on its way, as X does (its site keeps the posts and
 * people it has seen on the phone and draws the next screen from them). Lives in the page's memory
 * only, and goes with it.
 */
export type KnownPost = { post: FeedPost; viewerId: string | null; lang: "fr" | "en"; lowData?: boolean; isModerator?: boolean };
export type KnownPerson = Pick<FeedPost["author"], "id" | "handle" | "display_name" | "avatar_url" | "verified" | "account_type" | "is_owner"> & { lang: "fr" | "en" };
export type KnownChat = { title: string; avatar: React.ReactNode; badge: React.ReactNode };

const posts = new Map<string, KnownPost>();
const people = new Map<string, KnownPerson>();
const chats = new Map<string, KnownChat>();

function keep<T>(m: Map<string, T>, key: string, v: T, max: number) {
  m.delete(key);
  m.set(key, v);
  if (m.size > max) m.delete(m.keys().next().value as string);
}

export function knowPost(k: KnownPost) {
  keep(posts, k.post.id, k, 400);
  const a = k.post.author;
  if (a) keep(people, a.handle, { id: a.id, handle: a.handle, display_name: a.display_name, avatar_url: a.avatar_url, verified: a.verified, account_type: a.account_type, is_owner: a.is_owner, lang: k.lang }, 400);
}
export const knowChat = (id: string, c: KnownChat) => keep(chats, id, c, 200);
export const knownPost = (id: string) => posts.get(id);
export const knownPerson = (handle: string) => people.get(handle);
export const knownChat = (id: string) => chats.get(id);
