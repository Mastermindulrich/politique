import type { Db as SupabaseClient } from "@/lib/supabase/schema";

/**
 * Replying to a message, or marking a conversation read, straight from a phone notification, with
 * the app closed (app/api/app/reply and app/api/app/read). The phone's native code calls them with
 * the app's device token (lib/app-token.ts), so the server writes with the service role: the
 * rules the database applies to a member writing for themselves (messages_insert and its
 * restrictive policies) are checked here first, one by one.
 */

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_TEXT = 4000;

export type Refusal = { status: 400 | 401 | 403 | 404 | 503; error: string };

/** The body's conversation id and (for a reply) its text, or why not. */
export function readBody(body: unknown, needText: boolean): { cid: string; text: string } | Refusal {
  const b = (body && typeof body === "object" ? body : {}) as { conversation?: unknown; text?: unknown };
  const cid = typeof b.conversation === "string" && UUID.test(b.conversation) ? b.conversation : null;
  if (!cid) return { status: 400, error: "invalid" };
  const text = typeof b.text === "string" ? b.text.trim().slice(0, MAX_TEXT) : "";
  if (needText && !text) return { status: 400, error: "empty" };
  return { cid, text };
}

/**
 * May this member write in this conversation now? The same answer as the database gives the
 * member's own insert: messages_insert (not suspended, an active member: 0001 + 0033),
 * messages_not_blocked (0027), messages_group_can_send (0032) and the "messages" switch (0003).
 */
export async function canSend(db: SupabaseClient, uid: string, cid: string): Promise<Refusal | null> {
  const [profile, suspended, allowed, member, conv] = await Promise.all([
    db.from("profiles").select("id").eq("id", uid).maybeSingle(),
    db.rpc("is_suspended", { uid }),
    db.rpc("feature_allowed", { k: "messages" }),
    db.from("conversation_members").select("user_id, role").eq("conversation_id", cid).eq("user_id", uid).is("left_at", null).maybeSingle(),
    db.from("conversations").select("id, is_group, send_admins_only").eq("id", cid).maybeSingle(),
  ]);
  if (!profile.data) return { status: 401, error: "signed_out" };
  if (suspended.data === true) return { status: 403, error: "suspended" };
  if (allowed.data === false) return { status: 403, error: "messages_off" };
  if (!member.data || !conv.data) return { status: 403, error: "not_member" };
  const c = conv.data as { is_group: boolean; send_admins_only?: boolean | null };
  const me = member.data as { role?: string | null };
  if (c.is_group) {
    if (c.send_admins_only && me.role !== "admin") return { status: 403, error: "admins_only" };
    return null;
  }
  // One to one: nobody blocked anybody, either way.
  const { data: others } = await db.from("conversation_members").select("user_id").eq("conversation_id", cid).neq("user_id", uid);
  const ids = ((others ?? []) as { user_id: string }[]).map((o) => o.user_id);
  if (!ids.length) return { status: 403, error: "not_member" };
  const list = ids.join(",");
  const { count } = await db
    .from("blocks")
    .select("blocker_id", { count: "exact", head: true })
    .or(`and(blocker_id.eq.${uid},blocked_id.in.(${list})),and(blocked_id.eq.${uid},blocker_id.in.(${list}))`);
  if ((count ?? 0) > 0) return { status: 403, error: "blocked" };
  return null;
}

/**
 * The member read the conversation: the same marks as opening it (markRead, lib/data/messages.ts).
 * The read receipt only when the member sends them (profiles.read_receipts, 0017).
 */
export async function markReadFor(db: SupabaseClient, uid: string, cid: string): Promise<boolean> {
  const { data: p } = await db.from("profiles").select("read_receipts").eq("id", uid).maybeSingle();
  const receipts = (p as { read_receipts?: boolean } | null)?.read_receipts !== false;
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("conversation_members")
    .update(receipts ? { last_read_at: now, marked_unread: false, read_receipt_at: now } : { last_read_at: now, marked_unread: false })
    .eq("conversation_id", cid)
    .eq("user_id", uid)
    .select("user_id");
  if (error) console.error("app-read refused", error.code, error.message);
  await db.rpc("mark_delivered", { cid, who: uid });
  return !error && (data ?? []).length > 0;
}

/**
 * The app icon's count after the change, counted like the pushes count it (lib/push.ts): unread
 * notifications other than messages, plus conversations with something unread.
 */
export async function badgeFor(db: SupabaseClient, uid: string): Promise<number | null> {
  const [n, convs] = await Promise.all([
    db.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", uid).is("read_at", null).neq("type", "message"),
    db.from("conversation_members").select("last_read_at, conversations!inner(last_message_at)").eq("user_id", uid).not("conversations.last_message_at", "is", null).limit(5000),
  ]);
  if (n.error || convs.error) return null;
  type Row = { last_read_at: string | null; conversations: { last_message_at: string | null } | { last_message_at: string | null }[] | null };
  let unread = n.count ?? 0;
  for (const r of (convs.data ?? []) as Row[]) {
    const c = Array.isArray(r.conversations) ? r.conversations[0] : r.conversations;
    if (c?.last_message_at && (!r.last_read_at || Date.parse(r.last_read_at) < Date.parse(c.last_message_at))) unread++;
  }
  return unread;
}
