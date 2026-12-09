import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import type { Conversation, Message, MessageReaction } from "@/lib/types";
import { DM_BUCKET, DM_URL_TTL, attachmentsOf, pathsToSign } from "@/lib/dm-media";
import { fetchAuthors } from "./people";

/** One row of conversation_members: the shared read marks and the member's own view. */
type Member = {
  conversation_id: string;
  user_id: string;
  last_read_at: string | null;
  read_receipt_at: string | null;
  muted?: boolean;
  muted_until?: string | null;
  role?: "admin" | "member";
  pinned_at?: string | null;
  archived_at?: string | null;
  marked_unread?: boolean;
  /** Left the group or was removed (0033): reads it up to then, no longer a member. */
  left_at?: string | null;
};

export async function fetchConversations(supabase: SupabaseClient, viewerId: string): Promise<Conversation[]> {
  const { data: mine, error } = await supabase.from("conversation_members").select("conversation_id").eq("user_id", viewerId);
  // An empty inbox shown because the database did not answer would look like lost conversations.
  if (error) throw new Error(`conversations: ${error.message}`);
  const ids = ((mine ?? []) as { conversation_id: string }[]).map((m) => m.conversation_id);
  if (!ids.length) return [];
  const [convRes, memRes] = await Promise.all([
    // A one-to-one conversation shows up with its first message; a group as soon as it exists.
    supabase.from("conversations").select("*").in("id", ids).or("last_message_at.not.is.null,is_group.eq.true").order("last_message_at", { ascending: false, nullsFirst: true }).limit(50),
    supabase.from("conversation_members").select("conversation_id, user_id, last_read_at, read_receipt_at, muted, muted_until, pinned_at, archived_at, marked_unread, left_at").in("conversation_id", ids)
      .then((r: { data: unknown; error: unknown }) => (r.error ? supabase.from("conversation_members").select("conversation_id, user_id, last_read_at, read_receipt_at, muted, muted_until, pinned_at, archived_at, marked_unread").in("conversation_id", ids) : r)),
  ]);
  if (convRes.error) throw new Error(`conversations: ${convRes.error.message}`);
  const convs = (convRes.data ?? []) as Omit<Conversation, "members">[];
  const members = (memRes.data ?? []) as Member[];
  const authors = await fetchAuthors(supabase, members.map((m) => m.user_id));
  // last message of each conversation (one small query each; the list is capped at 50)
  const lasts = await Promise.all(
    convs.map((c) => supabase.from("messages").select("text, sender_id, created_at, media, kind, meta").eq("conversation_id", c.id).is("deleted_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle()),
  );
  const photos = await signGroupPhotos(supabase, convs);
  const rows = convs.map((c, i) => {
    // The viewer's own view of this conversation: pinned, archived, muted, unread again.
    const me = members.find((m) => m.conversation_id === c.id && m.user_id === viewerId);
    const last = (lasts[i].data as Conversation["last_message"]) ?? null;
    const left = me?.left_at ?? null;
    return {
      ...c,
      // A group the viewer has left is dated by the last thing they could read in it.
      last_message_at: left ? last?.created_at ?? left : c.last_message_at,
      left_at: left,
      members: members
        // Who is in it today, and the viewer (their read mark keeps the unread dot right).
        .filter((m) => m.conversation_id === c.id && (!m.left_at || m.user_id === viewerId))
        .map((m) => ({ user_id: m.user_id, last_read_at: m.last_read_at, read_receipt_at: m.read_receipt_at ?? null, profile: authors.get(m.user_id) ?? { id: m.user_id, handle: "compte", display_name: "Compte", avatar_url: null, verified: false, account_type: "citoyen" as const } })),
      last_message: last,
      pinned_at: me?.pinned_at ?? null,
      archived_at: me?.archived_at ?? null,
      marked_unread: Boolean(me?.marked_unread),
      muted: isMuted(me),
      muted_until: me?.muted_until ?? null,
      photo_url: c.photo_path ? photos[c.photo_path] ?? null : null,
    };
  });
  // Pinned conversations first, most recently pinned at the top, then the rest by their last
  // message. The query already ordered by last_message_at, so only the pinned ones move.
  return rows.sort((a, b) => {
    if (Boolean(a.pinned_at) !== Boolean(b.pinned_at)) return a.pinned_at ? -1 : 1;
    if (a.pinned_at && b.pinned_at) return b.pinned_at.localeCompare(a.pinned_at);
    return (b.last_message_at ?? "").localeCompare(a.last_message_at ?? "");
  });
}

/** Muted for good, or until a time that has not come yet (migration 0032). */
export function isMuted(m: { muted?: boolean; muted_until?: string | null } | undefined) {
  return Boolean(m?.muted) && (!m?.muted_until || Date.parse(m.muted_until) > Date.now());
}

/** Short-lived links to group photos (private bucket, members only, like the photos sent in them). */
export async function signGroupPhotos(supabase: SupabaseClient, convs: { photo_path?: string | null }[]): Promise<Record<string, string>> {
  const paths = Array.from(new Set(convs.map((c) => c.photo_path).filter((p): p is string => Boolean(p))));
  if (!paths.length) return {};
  const { data } = await supabase.storage.from(DM_BUCKET).createSignedUrls(paths, DM_URL_TTL);
  const out: Record<string, string> = {};
  for (const row of (data ?? []) as { path: string | null; signedUrl: string | null; error: string | null }[]) {
    if (row.path && row.signedUrl && !row.error) out[row.path] = row.signedUrl;
  }
  return out;
}

/**
 * The viewer has read this conversation up to now.
 *
 * last_read_at is what clears the unread dot and badge, and is always written. read_receipt_at is
 * what the other members are shown, and a member who sends no receipts writes nothing to it (see
 * migration 0017). A refusal is logged: for a week it was silent, a missing column grant (0019)
 * refused every one of these writes and the Messages badge came back on each refresh.
 */
export async function markRead(supabase: SupabaseClient, conversationId: string, viewerId: string, receipts: boolean) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("conversation_members")
    .update(receipts ? { last_read_at: now, marked_unread: false, read_receipt_at: now } : { last_read_at: now, marked_unread: false })
    .eq("conversation_id", conversationId)
    .eq("user_id", viewerId);
  if (error) console.error("mark-read refused", error.code, error.message);
  // What is read has reached this member: the sender's second tick (migration 0026).
  await markDelivered(supabase, conversationId);
}

/**
 * Everything in this conversation (or, without one, in all of the member's conversations) has
 * reached the member's phone or browser. Best effort: a refusal only costs a tick.
 */
export async function markDelivered(supabase: SupabaseClient, conversationId?: string | null) {
  const { error } = await supabase.rpc("mark_delivered", conversationId ? { cid: conversationId } : {});
  if (error && error.code !== "PGRST202") console.error("mark-delivered refused", error.code, error.message);
}

/**
 * The members of one conversation and their marks. role, joined_at and muted_until arrived with
 * 0032, delivered_at with 0026: without them, the rest.
 */
async function conversationMembers(supabase: SupabaseClient, id: string) {
  const history = await supabase.from("conversation_members").select("conversation_id, user_id, last_read_at, read_receipt_at, delivered_at, role, joined_at, muted, muted_until, left_at").eq("conversation_id", id);
  if (!history.error) return history;
  const groups = await supabase.from("conversation_members").select("conversation_id, user_id, last_read_at, read_receipt_at, delivered_at, role, joined_at, muted, muted_until").eq("conversation_id", id);
  if (!groups.error) return groups;
  const full = await supabase.from("conversation_members").select("conversation_id, user_id, last_read_at, read_receipt_at, delivered_at").eq("conversation_id", id);
  if (!full.error) return full;
  return supabase.from("conversation_members").select("conversation_id, user_id, last_read_at, read_receipt_at").eq("conversation_id", id);
}

export async function fetchConversation(supabase: SupabaseClient, id: string, viewerId: string) {
  const [convRes, memRes, msgRes] = await Promise.all([
    supabase.from("conversations").select("*").eq("id", id).maybeSingle(),
    conversationMembers(supabase, id),
    supabase.from("messages").select("*").eq("conversation_id", id).is("deleted_at", null).order("created_at", { ascending: false }).limit(100),
  ]);
  if (convRes.error && convRes.error.code !== "22P02") throw new Error(`conversation: ${convRes.error.message}`);
  if (msgRes.error) throw new Error(`messages: ${msgRes.error.message}`);
  if (!convRes.data) return null;
  const rows = (memRes.data ?? []) as { user_id: string; last_read_at: string | null; read_receipt_at: string | null; delivered_at?: string | null; role?: "admin" | "member"; joined_at?: string; muted?: boolean; muted_until?: string | null; left_at?: string | null }[];
  // The viewer's own row, there too after they left a group (they read it up to then).
  const me = rows.find((m) => m.user_id === viewerId);
  if (!me) return null;
  const members = rows.filter((m) => !m.left_at);
  const authors = await fetchAuthors(supabase, members.map((m) => m.user_id));
  return {
    me,
    conversation: {
      ...(convRes.data as Omit<Conversation, "members">),
      left_at: me.left_at ?? null,
      members: members.map((m) => ({ ...m, profile: authors.get(m.user_id)! })).filter((m) => m.profile),
    } as Conversation,
    messages: ((msgRes.data ?? []) as Message[]).reverse(),
  };
}

/** Short-lived links to the photos, videos and files of these messages (RLS: members only). */
export async function signAttachments(supabase: SupabaseClient, messages: Message[]): Promise<Record<string, string>> {
  const paths = Array.from(new Set(messages.flatMap((m) => pathsToSign(m.media))));
  if (!paths.length) return {};
  const { data } = await supabase.storage.from(DM_BUCKET).createSignedUrls(paths, DM_URL_TTL);
  const out: Record<string, string> = {};
  for (const row of (data ?? []) as { path: string | null; signedUrl: string | null; error: string | null }[]) {
    if (row.path && row.signedUrl && !row.error) out[row.path] = row.signedUrl;
  }
  return out;
}

/** Reactions to these messages (RLS: members only). Empty if anything goes wrong: never blocks the chat. */
export async function fetchReactions(supabase: SupabaseClient, conversationId: string, messages: Message[]): Promise<MessageReaction[]> {
  const ids = messages.map((m) => m.id);
  if (!ids.length) return [];
  const { data, error } = await supabase.from("message_reactions").select("message_id, user_id, emoji").eq("conversation_id", conversationId).in("message_id", ids);
  return error ? [] : ((data ?? []) as MessageReaction[]);
}

/** The photos and files shared in a conversation, newest first, for its info page. */
export async function fetchSharedMedia(supabase: SupabaseClient, conversationId: string, max = 24) {
  const { data } = await supabase
    .from("messages")
    .select("id, media, created_at")
    .eq("conversation_id", conversationId)
    .is("deleted_at", null)
    .neq("media", "[]")
    .order("created_at", { ascending: false })
    .limit(60);
  const rows = (data ?? []) as Pick<Message, "id" | "media" | "created_at">[];
  const items = rows.flatMap((m) => attachmentsOf(m.media).map((a) => ({ message_id: m.id, a }))).slice(0, max);
  const urls = await signAttachments(supabase, rows.map((r) => ({ ...r, media: items.filter((i) => i.message_id === r.id).map((i) => i.a) }) as unknown as Message));
  return { items, urls };
}
