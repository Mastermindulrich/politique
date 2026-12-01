import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import type { Conversation, Message, MessageReaction } from "@/lib/types";
import { DM_BUCKET, DM_URL_TTL, attachmentsOf } from "@/lib/dm-media";
import { fetchAuthors } from "./people";

export async function fetchConversations(supabase: SupabaseClient, viewerId: string): Promise<Conversation[]> {
  const { data: mine } = await supabase.from("conversation_members").select("conversation_id").eq("user_id", viewerId);
  const ids = ((mine ?? []) as { conversation_id: string }[]).map((m) => m.conversation_id);
  if (!ids.length) return [];
  const [convRes, memRes] = await Promise.all([
    // A one-to-one conversation shows up with its first message; a group as soon as it exists.
    supabase.from("conversations").select("*").in("id", ids).or("last_message_at.not.is.null,is_group.eq.true").order("last_message_at", { ascending: false, nullsFirst: true }).limit(50),
    supabase.from("conversation_members").select("conversation_id, user_id, last_read_at").in("conversation_id", ids),
  ]);
  const convs = (convRes.data ?? []) as Omit<Conversation, "members">[];
  const members = (memRes.data ?? []) as { conversation_id: string; user_id: string; last_read_at: string | null }[];
  const authors = await fetchAuthors(supabase, members.map((m) => m.user_id));
  // last message of each conversation (one small query each; the list is capped at 50)
  const lasts = await Promise.all(
    convs.map((c) => supabase.from("messages").select("text, sender_id, created_at, media").eq("conversation_id", c.id).is("deleted_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle()),
  );
  return convs.map((c, i) => ({
    ...c,
    members: members
      .filter((m) => m.conversation_id === c.id)
      .map((m) => ({ user_id: m.user_id, last_read_at: m.last_read_at, profile: authors.get(m.user_id) ?? { id: m.user_id, handle: "compte", display_name: "Compte", avatar_url: null, verified: false, account_type: "citoyen" as const } })),
    last_message: (lasts[i].data as Conversation["last_message"]) ?? null,
  }));
}

export async function fetchConversation(supabase: SupabaseClient, id: string, viewerId: string) {
  const [convRes, memRes, msgRes] = await Promise.all([
    supabase.from("conversations").select("*").eq("id", id).maybeSingle(),
    supabase.from("conversation_members").select("conversation_id, user_id, last_read_at").eq("conversation_id", id),
    supabase.from("messages").select("*").eq("conversation_id", id).is("deleted_at", null).order("created_at", { ascending: false }).limit(100),
  ]);
  if (!convRes.data) return null;
  const members = (memRes.data ?? []) as { user_id: string; last_read_at: string | null }[];
  if (!members.some((m) => m.user_id === viewerId)) return null;
  const authors = await fetchAuthors(supabase, members.map((m) => m.user_id));
  return {
    conversation: {
      ...(convRes.data as Omit<Conversation, "members">),
      members: members.map((m) => ({ ...m, profile: authors.get(m.user_id)! })).filter((m) => m.profile),
    } as Conversation,
    messages: ((msgRes.data ?? []) as Message[]).reverse(),
  };
}

/** Short-lived links to the photos, videos and files of these messages (RLS: members only). */
export async function signAttachments(supabase: SupabaseClient, messages: Message[]): Promise<Record<string, string>> {
  const paths = Array.from(new Set(messages.flatMap((m) => attachmentsOf(m.media).map((a) => a.path))));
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
