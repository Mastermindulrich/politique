import type { Db as SupabaseClient } from "@/lib/supabase/schema";
import { UUID } from "@/lib/app-messages";

type Refusal = { status: 400 | 403 | 503; error: string };
type Broadcast = (topic: string, event: string, payload: Record<string, unknown>) => Promise<boolean>;

export type Decline = { call: string; cid: string; busy?: true };

/** The body's call id and conversation id (and `busy`: already on a call), or why not. */
export function readDecline(body: unknown): Decline | Refusal {
  const b = (body && typeof body === "object" ? body : {}) as { call?: unknown; conversation?: unknown; busy?: unknown };
  if (typeof b.call !== "string" || !UUID.test(b.call) || typeof b.conversation !== "string" || !UUID.test(b.conversation)) return { status: 400, error: "invalid" };
  return { call: b.call.toLowerCase(), cid: b.conversation, ...(b.busy === true ? { busy: true as const } : {}) };
}

/**
 * "Decline" on the phone's own ringing screen, with the app closed: the caller's screen says "Call
 * declined" at once, as when the member declines inside the app (lib/call-session.ts, "decline"),
 * instead of ringing on for 45 seconds. The caller's page then stops the member's other phones
 * (endRing). A group call goes on for the others: only this member's own devices stop ringing (`silence`: their phones with the app closed).
 *
 * `busy`: the phone is already on another call (CallMessagingService.java), so the caller reads "Busy"
 * instead, as the page itself answers when it is open.
 *
 * Only for a conversation the member is in. The call id is random and only known to the two phones,
 * and a caller who is already talking to another of the member's phones ignores it.
 */
export async function declineCall(db: SupabaseClient, uid: string, ids: Decline, topics: { broadcast: Broadcast; inbox: string; silence?: (call: string) => Promise<unknown> }): Promise<Refusal | null> {
  const [member, conv] = await Promise.all([
    db.from("conversation_members").select("user_id").eq("conversation_id", ids.cid).eq("user_id", uid).is("left_at", null).maybeSingle(),
    db.from("conversations").select("id, is_group").eq("id", ids.cid).maybeSingle(),
  ]);
  if (member.error || conv.error) return { status: 503, error: "unavailable" };
  if (!member.data || !conv.data) return { status: 403, error: "not_member" };
  const told = await Promise.all([
    topics.broadcast(topics.inbox, "cancel", { call_id: ids.call }),
    (conv.data as { is_group: boolean }).is_group ? true : topics.broadcast(`call-${ids.call}`, "sig", { k: ids.busy ? "busy" : "decline", f: `notification-${uid}`, u: uid }),
  ]);
  // A group has no caller's page to stop this member's other phones. "Busy" is one phone speaking
  // for itself: the others ring on.
  if ((conv.data as { is_group: boolean }).is_group && !ids.busy) await topics.silence?.(ids.call).catch(() => undefined);
  // Not heard: the phone tries again (CallActionReceiver.java). Hearing it twice changes nothing.
  return told[1] ? null : { status: 503, error: "unavailable" };
}
