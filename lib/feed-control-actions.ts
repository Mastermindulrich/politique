"use server";

import { z } from "zod";
import { normalizeWord } from "@/lib/muted-words";
import { createClient, getViewer } from "@/lib/supabase/server";

/**
 * Members' own controls over their feeds (0020_feed_controls.sql): "Pas intéressé" on a post and
 * muted words. The database checks who may do what; these only pass the request on.
 */

type Result = { ok: true } | { ok: false; error: string };
const uuid = z.string().uuid();

export async function setNotInterested(postId: string, on: boolean): Promise<Result> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  if (!uuid.safeParse(postId).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  // The author is filled in by the database from the post; the value sent here is replaced.
  const { error } = on
    ? await supabase.from("not_interested").upsert({ user_id: viewer.id, post_id: postId, author_id: viewer.id }, { onConflict: "user_id,post_id", ignoreDuplicates: true })
    : await supabase.from("not_interested").delete().eq("user_id", viewer.id).eq("post_id", postId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function addMutedWord(word: string): Promise<{ ok: true; word: string } | { ok: false; error: string }> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const clean = normalizeWord(String(word ?? "")).slice(0, 40);
  if (clean.length < 2) return { ok: false, error: "too_short" };
  const supabase = await createClient();
  const { error } = await supabase.from("muted_words").insert({ user_id: viewer.id, word: clean });
  if (error && error.code !== "23505") return { ok: false, error: error.message.includes("muted_words_limit") ? "limit" : error.message };
  return { ok: true, word: clean };
}

export async function removeMutedWord(word: string): Promise<Result> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const supabase = await createClient();
  const { error } = await supabase.from("muted_words").delete().eq("user_id", viewer.id).eq("word", normalizeWord(String(word ?? "")));
  return error ? { ok: false, error: error.message } : { ok: true };
}
