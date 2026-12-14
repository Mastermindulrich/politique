"use server";

import { fetchBookmarks, fetchByCommune, fetchFollowing, fetchForYou, fetchHashtag, fetchProfilePosts, fetchArchive } from "@/lib/data/posts";
import { createClient, getViewer } from "@/lib/supabase/server";

// "Load more" server actions for <Feed>. Each takes (before, count) as its last two arguments.

/** `anchor` is the moment the feed was opened, carried on each post as created_at_sort. */
export async function loadForYou(anchor: string, count: number) {
  const viewer = await getViewer();
  return fetchForYou(await createClient(), viewer?.id ?? null, count, anchor);
}

export async function loadFollowing(before: string) {
  const viewer = await getViewer();
  if (!viewer) return [];
  return fetchFollowing(await createClient(), viewer.id, before);
}

export async function loadProfile(authorId: string, tab: "posts" | "replies" | "media" | "likes", before: string) {
  const viewer = await getViewer();
  return fetchProfilePosts(await createClient(), authorId, tab, viewer?.id ?? null, before);
}

export async function loadHashtag(tag: string, before: string) {
  const viewer = await getViewer();
  return fetchHashtag(await createClient(), tag, viewer?.id ?? null, before);
}

export async function loadCommune(communeId: number, before: string) {
  const viewer = await getViewer();
  return fetchByCommune(await createClient(), communeId, viewer?.id ?? null, before);
}

export async function loadBookmarks(before: string) {
  const viewer = await getViewer();
  if (!viewer) return [];
  return fetchBookmarks(await createClient(), viewer.id, before);
}

/** More of an office account's archived term (migration 0034). */
export async function loadArchive(termId: string, before: string) {
  if (!/^[0-9a-f-]{36}$/i.test(termId)) return [];
  const viewer = await getViewer();
  return fetchArchive(await createClient(), termId, viewer?.id ?? null, before);
}
