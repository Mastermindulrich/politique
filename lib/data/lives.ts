import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import { createServiceClient } from "@/lib/supabase/server";
import type { FeedPost, LiveInfo, Post } from "@/lib/types";
import { hydratePosts, LIVE_COLS } from "./posts";
import { must } from "@/lib/must-read";

/** Closes lives whose phone went quiet (lost network, app killed). Cheap: one indexed update. */
export async function sweepLives() {
  const svc = createServiceClient();
  if (svc) await svc.rpc("lives_sweep").then(() => undefined, () => undefined);
}

/**
 * The lives on air now, as feed posts, most watched first. Lives of people the viewer follows come
 * first. Blocked and muted authors are left out like everywhere else. Empty before migration 0028.
 */
export async function fetchLivesNow(supabase: SupabaseClient, viewerId: string | null, limit = 30): Promise<FeedPost[]> {
  // Side by side, so the feed does not wait one more trip: a live whose phone went quiet seconds
  // ago may show once more, and its room says "terminé".
  const [, livesRes] = await Promise.all([
    sweepLives(),
    supabase.from("lives").select(LIVE_COLS).eq("status", "live").not("post_id", "is", null).order("viewers_now", { ascending: false }).order("started_at", { ascending: false }).limit(limit),
  ]);
  const { data } = must(livesRes, "lives on air");
  if (!data?.length) return [];
  const lives = data as LiveInfo[];
  const [postsRes, followRes, blockRes, muteRes] = await Promise.all([
    supabase.from("posts").select("*").in("id", lives.map((l) => l.post_id!)).is("deleted_at", null).eq("is_hidden", false),
    viewerId ? supabase.from("follows").select("followee_id").eq("follower_id", viewerId) : Promise.resolve({ data: [] }),
    viewerId ? supabase.from("blocks").select("blocker_id, blocked_id").or(`blocker_id.eq.${viewerId},blocked_id.eq.${viewerId}`) : Promise.resolve({ data: [] }),
    viewerId ? supabase.from("mutes").select("muted_id").eq("muter_id", viewerId) : Promise.resolve({ data: [] }),
  ]);
  const hidden = new Set<string>([
    ...((blockRes.data ?? []) as { blocker_id: string; blocked_id: string }[]).flatMap((b) => [b.blocker_id, b.blocked_id]).filter((id) => id !== viewerId),
    ...((muteRes.data ?? []) as { muted_id: string }[]).map((m) => m.muted_id),
  ]);
  const followed = new Set(((followRes.data ?? []) as { followee_id: string }[]).map((f) => f.followee_id));
  must(postsRes, "posts of lives");
  const byId = new Map(((postsRes.data ?? []) as Post[]).map((p) => [p.id, p]));
  const ordered = lives
    .map((l) => byId.get(l.post_id!))
    .filter((p): p is Post => Boolean(p) && !hidden.has(p!.author_id))
    .sort((a, b) => Number(followed.has(b.author_id)) - Number(followed.has(a.author_id)));
  return hydratePosts(supabase, ordered, viewerId);
}

/** Recent lives that have ended (the Live tab's second list). */
export async function fetchRecentLives(supabase: SupabaseClient, viewerId: string | null, limit = 20): Promise<FeedPost[]> {
  const { data } = must(await supabase.from("lives").select(LIVE_COLS).eq("status", "ended").not("post_id", "is", null).order("started_at", { ascending: false }).limit(limit), "ended lives");
  if (!data?.length) return [];
  const ids = (data as LiveInfo[]).map((l) => l.post_id!);
  const { data: rows } = must(await supabase.from("posts").select("*").in("id", ids).is("deleted_at", null).eq("is_hidden", false), "posts of lives");
  const byId = new Map(((rows ?? []) as Post[]).map((p) => [p.id, p]));
  return hydratePosts(supabase, ids.map((id) => byId.get(id)).filter((p): p is Post => Boolean(p)), viewerId);
}

/** One live by its post, for the room. */
export async function fetchLiveByPost(supabase: SupabaseClient, postId: string): Promise<LiveInfo | null> {
  const { data } = must(await supabase.from("lives").select(LIVE_COLS).eq("post_id", postId).maybeSingle(), "live");
  return (data as LiveInfo | null) ?? null;
}
