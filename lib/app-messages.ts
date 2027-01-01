import { createHash } from "node:crypto";
import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import { readAll } from "@/lib/supabase/read-all";
import { must } from "@/lib/must-read";

/**
 * Replying to a message, or marking a conversation read, straight from a phone notification, with
 * the app closed (app/api/app/reply and app/api/app/read), and sending what another app shares
 * straight into a conversation on Android (app/api/app/conversations and app/api/app/send). The
 * phone's native code calls them with
 * the app's device token (lib/app-token.ts), so the server writes with the service role: the
 * rules the database applies to a member writing for themselves (messages_insert and its
 * restrictive policies) are checked here first, one by one.
 */

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_TEXT = 4000;

export type Refusal = { status: 400 | 401 | 403 | 404 | 503; error: string };

/**
 * The id of the message a phone sends from outside the page, made from the key the phone gave it
 * when it was typed. The same key always gives the same id, so when the answer was lost on a weak
 * network and the phone sends again, the database refuses the twin (its id is taken: 23505) and
 * nobody receives the message twice. The member and the conversation are part of it: a key can only
 * ever stand for one's own message. Null without a key (the iPhone, older Android builds).
 */
export function messageIdFor(uid: string, cid: string, key: unknown): string | null {
  if (typeof key !== "string" || !UUID.test(key)) return null;
  return idFrom(`app-message:${uid}:${cid}:${key}`);
}

/** The same for a post, a reply or a quote: published once however often the phone has to ask. */
export function postIdFor(uid: string, key: unknown): string | null {
  if (typeof key !== "string" || !UUID.test(key)) return null;
  return idFrom(`app-post:${uid}:${key}`);
}

function idFrom(name: string): string {
  const h = createHash("sha256").update(name.toLowerCase()).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Postgres: this id is already in the table. */
export const TAKEN = "23505";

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
  // Not known is none of the answers below: 401 makes the phone forget the account, and "not a
  // member" throws the message away. With 503 the phone keeps it and tries again.
  if ([profile, suspended, allowed, member, conv].some((r) => r.error)) return { status: 503, error: "unavailable" };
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
  const { data: others, error: othersError } = await db.from("conversation_members").select("user_id").eq("conversation_id", cid).neq("user_id", uid);
  if (othersError) return { status: 503, error: "unavailable" };
  const ids = ((others ?? []) as { user_id: string }[]).map((o) => o.user_id);
  if (!ids.length) return { status: 403, error: "not_member" };
  const list = ids.join(",");
  const { count, error: blocksError } = await db
    .from("blocks")
    .select("blocker_id", { count: "exact", head: true })
    .or(`and(blocker_id.eq.${uid},blocked_id.in.(${list})),and(blocked_id.eq.${uid},blocker_id.in.(${list}))`);
  if (blocksError) return { status: 503, error: "unavailable" };
  if ((count ?? 0) > 0) return { status: 403, error: "blocked" };
  // …and this person takes messages from this member (0036: everyone, accounts they follow, nobody).
  for (const other of ids) {
    const { data: ok } = await db.rpc("dm_allowed", { sender: uid, recipient: other });
    if (ok === false) return { status: 403, error: "dm_closed" };
  }
  return null;
}

/** Longer than any phone keeps a mark waiting (24 h, ReplyRules.KEEP_MS): an older one means nothing. */
const MAX_AGO = 30 * 24 * 60 * 60 * 1000;

/**
 * How long ago the member saw the newest message of the notification they marked as read, in
 * milliseconds. Measured by the phone (no two clocks to agree). Null when it does not say: now.
 */
export function readAgo(body: unknown): { ago: number | null } | Refusal {
  const ago = (body && typeof body === "object" ? body : {}) as { ago?: unknown };
  if (ago.ago === undefined || ago.ago === null) return { ago: null };
  if (typeof ago.ago !== "number" || !Number.isFinite(ago.ago) || ago.ago > MAX_AGO) return { status: 400, error: "invalid" };
  return { ago: Math.max(0, ago.ago) };
}

/**
 * The member read the conversation: the same marks as opening it (markRead, lib/data/messages.ts).
 * The read receipt only when the member sends them (profiles.read_receipts, 0017).
 *
 * With `ago` the conversation is read up to what the notification showed, as WhatsApp does, and not
 * up to now: on a weak network the mark arrives later, and a message sent in between was never seen.
 * It never goes back either: what was read since stays read.
 *
 * "unavailable" when the database did not answer: the phone keeps the mark and tries again.
 */
export async function markReadFor(db: SupabaseClient, uid: string, cid: string, ago: number | null = null): Promise<"ok" | "not_member" | "unavailable"> {
  const { data: p, error: unknown } = await db.from("profiles").select("read_receipts").eq("id", uid).maybeSingle();
  // Not known whether this member sends read receipts: never sent by guess.
  if (unknown) return "unavailable";
  const receipts = (p as { read_receipts?: boolean } | null)?.read_receipts !== false;
  const at = new Date(Date.now() - (ago ?? 0)).toISOString();
  let update = db
    .from("conversation_members")
    .update(receipts ? { last_read_at: at, marked_unread: false, read_receipt_at: at } : { last_read_at: at, marked_unread: false })
    .eq("conversation_id", cid)
    .eq("user_id", uid);
  if (ago !== null) update = update.or(`last_read_at.is.null,last_read_at.lt.${at}`);
  const { data, error } = await update.select("user_id");
  if (error) {
    console.error("app-read refused", error.code, error.message);
    return "unavailable";
  }
  if (!(data ?? []).length) {
    if (ago === null) return "not_member";
    // Nothing written: not a member, or already read further than this.
    const { data: mine, error: unread } = await db.from("conversation_members").select("user_id").eq("conversation_id", cid).eq("user_id", uid).maybeSingle();
    if (unread) return "unavailable";
    if (!mine) return "not_member";
  }
  await db.rpc("mark_delivered", { cid, who: uid });
  return "ok";
}

/**
 * The app icon's count after the change, counted like the pushes count it (lib/push.ts): unread
 * notifications other than messages, plus conversations with something unread.
 */
export async function badgeFor(db: SupabaseClient, uid: string): Promise<number | null> {
  const [n, convs] = await Promise.all([
    db.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", uid).is("read_at", null).neq("type", "message"),
    readAll((from, to) => db.from("conversation_members").select("last_read_at, conversations!inner(last_message_at)").eq("user_id", uid).not("conversations.last_message_at", "is", null).order("conversation_id").range(from, to), { max: 10_000 }),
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

/** A conversation the phone can offer in its share sheet, or the site in "Envoyer dans une discussion". */
export type ShareTarget = { id: string; name: string; avatar: string | null; group: boolean; handle?: string | null; members?: number; archived?: boolean };

/** Lower case without accents: "Kouassi Évelyne" is found with "evelyne". */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/**
 * The conversations the member used last and may write in: what Android shows as people in its
 * share sheet (mobile/android, Conversations.java), and the list of the "send to a chat" pickers
 * (the iPhone and Android share sheets, and the site's own sheet). Groups the member left or may
 * not write in, and people blocked either way are left out; canSend still decides at sending time.
 *
 * Without a search, archived conversations stay out (as on WhatsApp's first screen); a search
 * finds them too, by name or @handle, accents ignored. A group without a name is named after
 * its first members, as the list of messages names it.
 */
export async function shareTargets(db: SupabaseClient, uid: string, opts: { max?: number; q?: string; archived?: boolean } = {}): Promise<ShareTarget[]> {
  const max = Math.min(Math.max(1, opts.max ?? 6), 200);
  const q = fold(opts.q ?? "").slice(0, 60);
  type Conv = { id: string; is_group: boolean; title: string | null; last_message_at: string | null; send_admins_only?: boolean | null };
  const withArchived = Boolean(q || opts.archived);
  let mineQuery = db.from("conversation_members").select("conversation_id, role, archived_at").eq("user_id", uid).is("left_at", null);
  if (!withArchived) mineQuery = mineQuery.is("archived_at", null);
  const { data: mine } = must(await mineQuery.limit(300), "my conversations");
  type Mine = { conversation_id: string; role?: string | null; archived_at?: string | null };
  const role = new Map(((mine ?? []) as Mine[]).map((m) => [m.conversation_id, m.role ?? "member"]));
  const archived = new Set(((mine ?? []) as Mine[]).filter((m) => m.archived_at).map((m) => m.conversation_id));
  if (!role.size) return [];
  const foundRes = await db
    .from("conversations")
    .select("id, is_group, title, last_message_at, send_admins_only")
    .in("id", Array.from(role.keys()))
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(300);
  const { data: found } = must(foundRes, "conversations");
  const at = (c: Conv) => (c.last_message_at ? Date.parse(c.last_message_at) : 0);
  const convs = ((found ?? []) as Conv[])
    // A one-to-one conversation counts from its first message; a group as soon as it exists.
    .filter((c) => (c.last_message_at || c.is_group) && !(c.is_group && c.send_admins_only && role.get(c.id) !== "admin"))
    .sort((x, y) => at(y) - at(x))
    .slice(0, withArchived ? 300 : max * 2);
  if (!convs.length) return [];

  const ids = convs.map((c) => c.id);
  const { data: members } = await readAll<{ conversation_id: string; user_id: string }>((from, to) => db.from("conversation_members").select("conversation_id, user_id").in("conversation_id", ids).neq("user_id", uid).is("left_at", null).order("conversation_id").order("user_id").range(from, to), { max: 10_000 });
  const others = new Map<string, string[]>();
  for (const m of (members ?? []) as { conversation_id: string; user_id: string }[]) others.set(m.conversation_id, [...(others.get(m.conversation_id) ?? []), m.user_id]);
  const people = new Map<string, { display_name: string; avatar_url: string | null; handle?: string | null }>();
  const blocked = new Set<string>();
  const everyone = Array.from(new Set(Array.from(others.values()).flat())).slice(0, 1000);
  if (everyone.length) {
    const direct = Array.from(new Set(convs.filter((c) => !c.is_group).flatMap((c) => others.get(c.id) ?? [])));
    const list = direct.join(",");
    const [profiles, blocks] = await Promise.all([
      db.from("profiles").select("id, display_name, avatar_url, handle").in("id", everyone),
      direct.length
        ? db.from("blocks").select("blocker_id, blocked_id").or(`and(blocker_id.eq.${uid},blocked_id.in.(${list})),and(blocked_id.eq.${uid},blocker_id.in.(${list}))`)
        : Promise.resolve({ data: [] }),
    ]);
    for (const p of (profiles.data ?? []) as { id: string; display_name: string; avatar_url: string | null; handle?: string | null }[]) people.set(p.id, p);
    for (const b of (blocks.data ?? []) as { blocker_id: string; blocked_id: string }[]) blocked.add(b.blocker_id === uid ? b.blocked_id : b.blocker_id);
  }
  const safe = (u: string | null | undefined) => (u?.startsWith("https://") ? u : null);
  const all = convs.flatMap((c): ShareTarget[] => {
    const who = others.get(c.id) ?? [];
    if (c.is_group) {
      const named = who.map((id) => people.get(id)?.display_name.split(" ")[0]).filter(Boolean).slice(0, 3).join(", ");
      const name = c.title?.trim() || named;
      return name ? [{ id: c.id, name: name.slice(0, 60), avatar: null, group: true, members: who.length + 1, ...(archived.has(c.id) ? { archived: true } : {}) }] : [];
    }
    const p = who[0] && !blocked.has(who[0]) ? people.get(who[0]) : undefined;
    // A conversation whose other member closed their account has nobody to send to.
    return p ? [{ id: c.id, name: p.display_name.slice(0, 60), avatar: safe(p.avatar_url), group: false, handle: p.handle ?? null, ...(archived.has(c.id) ? { archived: true } : {}) }] : [];
  });
  const hits = q ? all.filter((t) => fold(t.name).includes(q) || (t.handle ? fold(t.handle).includes(q.replace(/^@/, "")) : false)) : all;
  return hits.slice(0, max);
}

/** The few conversations Android lists as people in its share sheet (Conversations.java). */
export async function recentConversations(db: SupabaseClient, uid: string, max = 6): Promise<ShareTarget[]> {
  return (await shareTargets(db, uid, { max })).map(({ id, name, avatar, group }) => ({ id, name, avatar, group }));
}
