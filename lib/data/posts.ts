import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import type { ContextNote, FeedPost, LiveInfo, Poll, Post, PostLabel, Profile } from "@/lib/types";
import { entitiesOf } from "@/lib/text-entities";
import { hasMutedWord } from "@/lib/muted-words";
import { must } from "@/lib/must-read";

export const AUTHOR_COLS = "id, handle, display_name, avatar_url, verified, account_type, is_owner";
export const PAGE = 25;
/** What members may read of a live (0028 grants only these columns). */
export const LIVE_COLS = "id, post_id, author_id, status, started_at, ended_at, viewers_now, viewers_peak";

type Author = FeedPost["author"];

const withoutSensitiveMedia = (p: Post): Post => ((p.sensitive || p.age_held) && p.media.length ? { ...p, media: [], link: null, media_withheld: true } : p);

/**
 * Turns raw post rows into FeedPost objects: author, poll, quoted post, labels
 * and the viewer's own like/repost/bookmark/vote state. Five small queries,
 * whatever the page size.
 */
export async function hydratePosts(supabase: SupabaseClient, rows: Post[], viewerId: string | null): Promise<FeedPost[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const quotedIds = rows.map((r) => r.quoted_id).filter((x): x is string => Boolean(x));

  const [quotedRes] = await Promise.all([
    quotedIds.length ? supabase.from("posts").select("*").in("id", quotedIds) : Promise.resolve({ data: [] as Post[] }),
  ]);
  // Sensitive photos need an account: a signed-out visitor's page does not even carry their address.
  if (!viewerId) rows = rows.map(withoutSensitiveMedia);
  const quotedRows = ((must(quotedRes, "quoted posts").data ?? []) as Post[]).map((q) => (viewerId ? q : withoutSensitiveMedia(q)));
  const authorIds = Array.from(new Set([...rows.map((r) => r.author_id), ...quotedRows.map((r) => r.author_id)]));
  const allIds = [...ids, ...quotedRows.map((q) => q.id)];

  // Posts that limit replies to "accounts the author follows": does each author follow the viewer?
  const gated = rows.filter((r) => !r.parent_id && r.reply_policy === "following" && r.author_id !== viewerId);
  const liveIds = rows.map((r) => r.live_id).filter((x): x is string => Boolean(x));
  const [authorsRes, pollsRes, labelsRes, likesRes, repostsRes, bookmarksRes, votesRes, followsMeRes, notesRes, livesRes] = await Promise.all([
    supabase.from("profiles").select(AUTHOR_COLS).in("id", authorIds),
    supabase.from("polls").select("*").in("post_id", allIds),
    supabase.from("post_labels").select("*").in("post_id", ids),
    viewerId ? supabase.from("likes").select("post_id").eq("user_id", viewerId).in("post_id", allIds) : Promise.resolve({ data: [] }),
    viewerId ? supabase.from("reposts").select("post_id").eq("user_id", viewerId).in("post_id", allIds) : Promise.resolve({ data: [] }),
    viewerId ? supabase.from("bookmarks").select("post_id").eq("user_id", viewerId).in("post_id", allIds) : Promise.resolve({ data: [] }),
    viewerId ? supabase.from("poll_votes").select("post_id, option_idx").eq("user_id", viewerId).in("post_id", allIds) : Promise.resolve({ data: [] }),
    viewerId && gated.length ? supabase.from("follows").select("follower_id").eq("followee_id", viewerId).in("follower_id", gated.map((r) => r.author_id)) : Promise.resolve({ data: [] }),
    // Notes de contexte rated helpful (0023). Before that migration runs this simply errors: no notes.
    supabase.rpc("shown_notes", { ids }),
    liveIds.length ? supabase.from("lives").select(LIVE_COLS).in("id", liveIds) : Promise.resolve({ data: [] }),
  ]);
  // A post whose author could not be read must not be shown as written by nobody.
  must(authorsRes, "authors");
  const lives = new Map(((livesRes.data ?? []) as LiveInfo[]).map((l) => [l.id, l]));
  const notes = new Map<string, ContextNote>(
    ((notesRes.error ? [] : notesRes.data ?? []) as (ContextNote & { post_id: string })[]).map((n) => [n.post_id, { id: n.id, classification: n.classification, text: n.text, source_url: n.source_url }]),
  );
  const followsMe = new Set(((followsMeRes.data ?? []) as { follower_id: string }[]).map((x) => x.follower_id));
  const canReply = (r: Post) => {
    const p = r.reply_policy ?? "everyone";
    if (r.parent_id || p === "everyone") return undefined;
    if (!viewerId) return false;
    if (r.author_id === viewerId) return true;
    if (p === "mentioned") return r.mentions.includes(viewerId);
    if (p === "following") return followsMe.has(r.author_id);
    return false;
  };

  const authors = new Map<string, Author>(((authorsRes.data ?? []) as Author[]).map((a) => [a.id, a]));
  const polls = new Map<string, Poll>(((pollsRes.data ?? []) as Poll[]).map((p) => [p.post_id, p]));
  const labels = new Map<string, PostLabel[]>();
  for (const l of (labelsRes.data ?? []) as PostLabel[]) labels.set(l.post_id, [...(labels.get(l.post_id) ?? []), l]);
  const liked = new Set(((likesRes.data ?? []) as { post_id: string }[]).map((x) => x.post_id));
  const reposted = new Set(((repostsRes.data ?? []) as { post_id: string }[]).map((x) => x.post_id));
  const bookmarked = new Set(((bookmarksRes.data ?? []) as { post_id: string }[]).map((x) => x.post_id));
  const voted = new Map(((votesRes.data ?? []) as { post_id: string; option_idx: number }[]).map((x) => [x.post_id, x.option_idx]));
  const quoted = new Map(quotedRows.map((q) => [q.id, q]));

  const fallback = (id: string): Author => ({ id, handle: "compte", display_name: "Compte", avatar_url: null, verified: false, account_type: "citoyen" });

  return rows.map((r) => {
    const q = r.quoted_id ? quoted.get(r.quoted_id) : null;
    return {
      ...r,
      author: authors.get(r.author_id) ?? fallback(r.author_id),
      poll: polls.get(r.id) ?? null,
      live: r.live_id ? lives.get(r.live_id) ?? null : null,
      quoted: q ? { ...q, author: authors.get(q.author_id) ?? fallback(q.author_id) } : null,
      labels: labels.get(r.id) ?? [],
      liked: liked.has(r.id),
      reposted: reposted.has(r.id),
      bookmarked: bookmarked.has(r.id),
      voted: voted.get(r.id) ?? null,
      entities: entitiesOf(r.text),
      context_note: notes.get(r.id) ?? null,
      can_reply: canReply(r),
    };
  });
}

/**
 * "Pour vous": ranked by the SQL function, then hydrated. `anchor` is when the member opened the
 * feed: every page of one visit passes the same moment, so the order holds from page to page.
 * It rides along on each post as created_at_sort, which <Feed> hands back for the next page.
 */
export async function fetchForYou(supabase: SupabaseClient, viewerId: string | null, offset = 0, anchor?: string) {
  const at = anchor && !Number.isNaN(Date.parse(anchor)) ? anchor : new Date().toISOString();
  // Lives on air open the first page: the most watched, people you follow first (lib/data/lives.ts).
  const [{ data, error }, lives] = await Promise.all([
    supabase.rpc("feed_for_you", { lim: PAGE, before: at, off: offset }),
    offset === 0 ? import("./lives").then((m) => m.fetchLivesNow(supabase, viewerId, 3)).catch(() => [] as FeedPost[]) : Promise.resolve([] as FeedPost[]),
  ]);
  const onAir = lives.map((p) => ({ ...p, reason: "en_direct", created_at_sort: at }));
  // A failed read is not the end of the feed: the page (or the "Réessayer" strip) asks again.
  if (error) throw new Error(`feed_for_you: ${error.message}`);
  if (!data?.length) return onAir;
  const skip = new Set(onAir.map((p) => p.id));
  const ranked = (data as { post_id: string; score: number; reason: string }[]).filter((r) => !skip.has(r.post_id));
  const { data: rows } = must(await supabase.from("posts").select("*").in("id", ranked.map((r) => r.post_id)), "feed posts");
  const byId = new Map(((rows ?? []) as Post[]).map((p) => [p.id, p]));
  const ordered = ranked.map((r) => byId.get(r.post_id)).filter((p): p is Post => Boolean(p));
  const hydrated = await hydratePosts(supabase, ordered, viewerId);
  const reasons = new Map(ranked.map((r) => [r.post_id, r.reason]));
  return [...onAir, ...hydrated.map((p) => ({ ...p, reason: reasons.get(p.id) ?? null, created_at_sort: at }))];
}

/** The viewer's muted words, already lower case and without accents. */
export async function fetchMutedWords(supabase: SupabaseClient, viewerId: string) {
  const { data } = await supabase.from("muted_words").select("word").eq("user_id", viewerId).order("created_at", { ascending: false });
  return ((data ?? []) as { word: string }[]).map((w) => w.word);
}

/** "Abonnements": chronological posts and reposts from followed accounts. */
export async function fetchFollowing(supabase: SupabaseClient, viewerId: string, before?: string) {
  const { data: f, error } = await supabase.from("follows").select("followee_id").eq("follower_id", viewerId);
  if (error) throw new Error(`following: ${error.message}`);
  const ids = [viewerId, ...((f ?? []) as { followee_id: string }[]).map((x) => x.followee_id)];
  const cutoff = before ?? new Date().toISOString();
  const [postsRes, repostsRes, muted] = await Promise.all([
    supabase.from("posts").select("*").in("author_id", ids).neq("kind", "reply").is("deleted_at", null).eq("is_hidden", false).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(PAGE),
    supabase.from("reposts").select("post_id, user_id, created_at").in("user_id", ids).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(PAGE),
    fetchMutedWords(supabase, viewerId),
  ]);
  // A failed read is not the end of the feed (see fetchForYou).
  if (postsRes.error) throw new Error(`following: ${postsRes.error.message}`);
  const posts = (postsRes.data ?? []) as Post[];
  const reposts = (repostsRes.data ?? []) as { post_id: string; user_id: string; created_at: string }[];
  let repostPosts: Post[] = [];
  if (reposts.length) {
    const { data } = await supabase.from("posts").select("*").in("id", reposts.map((r) => r.post_id)).is("deleted_at", null).eq("is_hidden", false);
    repostPosts = (data ?? []) as Post[];
  }
  const reposters = new Map<string, Pick<Profile, "handle" | "display_name">>();
  if (reposts.length) {
    const { data } = await supabase.from("profiles").select("id, handle, display_name").in("id", Array.from(new Set(reposts.map((r) => r.user_id))));
    for (const p of (data ?? []) as { id: string; handle: string; display_name: string }[]) reposters.set(p.id, p);
  }
  // merge by activity time
  type Item = { post: Post; at: string; by: Pick<Profile, "handle" | "display_name"> | null };
  const items: Item[] = [
    ...posts.map((p) => ({ post: p, at: p.created_at, by: null })),
    ...reposts.map((r) => ({ post: repostPosts.find((p) => p.id === r.post_id)!, at: r.created_at, by: reposters.get(r.user_id) ?? null })).filter((i) => i.post),
  ];
  items.sort((a, b) => (a.at < b.at ? 1 : -1));
  const seen = new Set<string>();
  // Muted words are taken out after paging, so a page full of them still moves the cursor on.
  const page = items.filter((i) => (seen.has(i.post.id) ? false : (seen.add(i.post.id), true))).slice(0, PAGE);
  const shown = page.filter((i) => i.post.author_id === viewerId || !hasMutedWord(i.post.text, muted));
  const hydrated = await hydratePosts(supabase, shown.map((i) => i.post), viewerId);
  const out = hydrated.map((p, i) => ({ ...p, reposted_by: shown[i].by, created_at_sort: shown[i].at })) as (FeedPost & { created_at_sort: string })[];
  // A full page where every post was muted would look like the end of the feed: read on instead.
  if (!out.length && page.length === PAGE) return fetchFollowing(supabase, viewerId, page[page.length - 1].at);
  return out;
}

export async function fetchPost(supabase: SupabaseClient, id: string, viewerId: string | null) {
  const { data, error } = await supabase.from("posts").select("*").eq("id", id).maybeSingle();
  // A malformed id is simply "no such post"; any other failure is not, and must not show a 404.
  if (error && error.code !== "22P02") throw new Error(`post: ${error.message}`);
  if (!data) return null;
  const [p] = await hydratePosts(supabase, [data as Post], viewerId);
  return p ?? null;
}

/** Ancestors (oldest first) and direct replies of a post. */
export async function fetchThread(supabase: SupabaseClient, post: Post, viewerId: string | null) {
  const ancestors: Post[] = [];
  let cur = post;
  for (let i = 0; i < 20 && cur.parent_id; i++) {
    const { data } = await supabase.from("posts").select("*").eq("id", cur.parent_id).maybeSingle();
    if (!data) break;
    ancestors.unshift(data as Post);
    cur = data as Post;
  }
  const { data: replies } = must(await supabase.from("posts").select("*").eq("parent_id", post.id).is("deleted_at", null).order("like_count", { ascending: false }).order("created_at", { ascending: true }).limit(100), "replies");
  const [a, r] = await Promise.all([hydratePosts(supabase, ancestors, viewerId), hydratePosts(supabase, (replies ?? []) as Post[], viewerId)]);
  return { ancestors: a, replies: r };
}

/**
 * An office account's earlier terms (migration 0034): their posts live in the archives, not on the
 * profile, as X moved @POTUS's posts to its archive account. Empty for every other account, and
 * before the migration.
 */
export async function officeTerms(supabase: SupabaseClient, profileId: string): Promise<OfficeTerm[]> {
  const { data, error } = await supabase.from("office_terms").select("id, holder_name, started_at, ended_at, posts_count").eq("profile_id", profileId).order("ended_at", { ascending: false });
  return error ? [] : ((data ?? []) as OfficeTerm[]);
}
export type OfficeTerm = { id: string; holder_name: string; started_at: string | null; ended_at: string; posts_count: number };

/** "2021 – 2026", the years an archived term covers. */
export function termYears(tm: { started_at: string | null; ended_at: string }, lang: "fr" | "en") {
  const end = new Date(tm.ended_at).getFullYear();
  const start = tm.started_at ? new Date(tm.started_at).getFullYear() : null;
  return start && start !== end ? `${start} – ${end}` : lang === "fr" ? `jusqu'en ${end}` : `until ${end}`;
}


export async function fetchProfilePosts(supabase: SupabaseClient, authorId: string, tab: "posts" | "replies" | "media" | "likes", viewerId: string | null, before?: string, hideArchived?: boolean) {
  const cutoff = before ?? new Date().toISOString();
  // Asked for when not told: an office account that changed hands shows only the current term.
  const archived = hideArchived ?? (tab !== "likes" && (await officeTerms(supabase, authorId)).length > 0);
  if (tab === "likes") {
    const { data: likes } = must(await supabase.from("likes").select("post_id, created_at").eq("user_id", authorId).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(PAGE), "likes");
    const ids = ((likes ?? []) as { post_id: string }[]).map((l) => l.post_id);
    if (!ids.length) return [];
    const { data } = must(await supabase.from("posts").select("*").in("id", ids).is("deleted_at", null), "liked posts");
    const byId = new Map(((data ?? []) as Post[]).map((p) => [p.id, p]));
    return hydratePosts(supabase, ids.map((i) => byId.get(i)).filter((p): p is Post => Boolean(p)), viewerId);
  }
  let q = supabase.from("posts").select("*").eq("author_id", authorId).is("deleted_at", null).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(PAGE);
  if (tab === "posts") q = q.neq("kind", "reply");
  if (tab === "replies") q = q.eq("kind", "reply");
  if (tab === "media") q = q.neq("media", "[]");
  if (archived) q = q.is("office_term_id", null);
  // The pinned post opens the first page of the profile's own posts.
  const [page, pinned] = await Promise.all([
    q,
    tab === "posts" && !before ? supabase.from("posts").select("*").eq("author_id", authorId).eq("is_pinned", true).is("deleted_at", null).limit(1) : Promise.resolve({ data: [] }),
  ]);
  const { data } = must(page, "profile posts");
  const top = ((pinned.data ?? []) as Post[])[0];
  const rows = (data ?? []) as Post[];
  return hydratePosts(supabase, top ? [top, ...rows.filter((p) => p.id !== top.id)] : rows, viewerId);
}

export async function fetchHashtag(supabase: SupabaseClient, tag: string, viewerId: string | null, before?: string) {
  const cutoff = before ?? new Date().toISOString();
  const { data } = must(await supabase.from("posts").select("*").contains("hashtags", [tag.toLowerCase()]).is("deleted_at", null).eq("is_hidden", false).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(PAGE), "hashtag");
  return hydratePosts(supabase, (data ?? []) as Post[], viewerId);
}

export async function fetchByCommune(supabase: SupabaseClient, communeId: number, viewerId: string | null, before?: string) {
  const cutoff = before ?? new Date().toISOString();
  const { data } = must(await supabase.from("posts").select("*").eq("commune_id", communeId).neq("kind", "reply").is("deleted_at", null).eq("is_hidden", false).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(PAGE), "commune posts");
  return hydratePosts(supabase, (data ?? []) as Post[], viewerId);
}

export async function fetchBookmarks(supabase: SupabaseClient, viewerId: string, before?: string) {
  const cutoff = before ?? new Date().toISOString();
  const { data: bm } = must(await supabase.from("bookmarks").select("post_id").eq("user_id", viewerId).lt("created_at", cutoff).order("created_at", { ascending: false }).limit(PAGE), "bookmarks");
  const ids = ((bm ?? []) as { post_id: string }[]).map((b) => b.post_id);
  if (!ids.length) return [];
  const { data } = must(await supabase.from("posts").select("*").in("id", ids).is("deleted_at", null), "bookmarked posts");
  const byId = new Map(((data ?? []) as Post[]).map((p) => [p.id, p]));
  return hydratePosts(supabase, ids.map((i) => byId.get(i)).filter((p): p is Post => Boolean(p)), viewerId);
}

export async function searchPosts(supabase: SupabaseClient, q: string, viewerId: string | null) {
  const { data } = must(await supabase.rpc("search_posts", { q, lim: 30 }), "search posts");
  return hydratePosts(supabase, (data ?? []) as Post[], viewerId);
}

/** The posts of an office account's archived term, newest first (public, like an archived X account). */
export async function fetchArchive(supabase: SupabaseClient, termId: string, viewerId: string | null, before?: string) {
  const { data } = must(await supabase.rpc("office_term_posts", { term: termId, before: before ?? null, lim: PAGE }), "archive");
  return hydratePosts(supabase, (data ?? []) as Post[], viewerId);
}
