import webpush from "web-push";
import { createServiceClient } from "@/lib/supabase/server";
import { messagePreview } from "@/lib/dm-media";
import { apnsConfigured, fcmConfigured, NATIVE_PREFIX, sendNative } from "@/lib/native-push";
import { DOC_LABEL, REPORT_STATUS, daysUntil, type DocType } from "@/lib/everyday";
import { DEFAULT_PREFS, describe, hrefFor, type Lang, type NotifType } from "@/lib/notify";

/**
 * Web Push sender. Keys come from the host's environment, never from the repo:
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: or https: URL).
 */
let ready: boolean | null = null;
/** Web Push or native (app) push: at least one way to reach a device. */
export const pushConfigured = () => webPushConfigured() || fcmConfigured() || apnsConfigured();
function webPushConfigured() {
  if (ready !== null) return ready;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return (ready = false);
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://www.politique-ci.com", pub, priv);
  return (ready = true);
}

type Row = { id: string; user_id: string; actor_id: string | null; type: NotifType; post_id: string | null; ref_id: string | null; created_at: string };
type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };
export type PushPayload = {
  title: string;
  body: string;
  url: string;
  tag: string;
  icon?: string;
  badge?: string;
  ts: number;
  type: NotifType | "call";
  unread?: number;
  /** Who it is from, and a photo to show (native apps only). */
  sender?: { id: string; name: string; avatar: string | null };
  image?: string | null;
  /** Calls only: lets the apps ring natively (and stop). `first` is the first ring of the call. */
  call?: CallInfo & { ringing: boolean };
};
export type CallInfo = { id: string; caller: string; video: boolean; first?: boolean; cancelOnly?: boolean };

const URGENT: NotifType[] = ["message", "reply", "mention", "quote", "official_post", "interpellation_answer", "moderation", "verification", "alert", "live"];

/** Sends every subscription of a user one payload. Removes subscriptions the push service says are gone. */
async function sendTo(subs: Sub[], payload: PushPayload) {
  const svc = createServiceClient();
  const gone: string[] = [];
  const used: string[] = [];
  const call = payload.call;
  const voip = (s: Sub) => s.endpoint.startsWith(`${NATIVE_PREFIX}ios-voip/`);
  const hasVoip = subs.some(voip);
  await Promise.all(
    subs.map(async (s) => {
      // iPhone VoIP tokens are for calls only: one push to ring (CallKit), one to stop.
      if (voip(s) && (!call || (call.ringing && !call.first))) return;
      // That iPhone rings through CallKit, so no "incoming call" banner on top of it.
      if (call && hasVoip && s.endpoint.startsWith(`${NATIVE_PREFIX}ios/`) && (call.ringing || call.cancelOnly)) return;
      // "Stop ringing" only means something to the apps that ring natively.
      if (call?.cancelOnly && !voip(s) && !s.endpoint.startsWith(`${NATIVE_PREFIX}android/`)) return;
      // Android and iOS apps: native push (FCM / APNs).
      if (s.endpoint.startsWith(NATIVE_PREFIX)) {
        const r = await sendNative(s.endpoint, {
          title: payload.title,
          body: payload.body,
          url: payload.url,
          tag: payload.tag,
          type: payload.type,
          urgent: payload.type === "call" || URGENT.includes(payload.type),
          ttlSeconds: payload.type === "call" ? 60 : payload.type === "message" ? 60 * 60 * 24 : 60 * 60 * 12,
          badge: payload.unread,
          sender: payload.sender,
          image: payload.image,
          call,
        });
        if (r === "ok") used.push(s.id);
        else if (r === "gone") gone.push(s.id);
        return;
      }
      if (!webPushConfigured()) return;
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
          // A ringing call is worthless a minute later; messages keep for a day.
          TTL: payload.type === "call" ? 60 : payload.type === "message" ? 60 * 60 * 24 : 60 * 60 * 12,
          urgency: payload.type === "call" || URGENT.includes(payload.type) ? "high" : "normal",
          topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
          timeout: 8000,
        });
        used.push(s.id);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.id);
        else console.error("push failed", code, (e as Error).message);
      }
    }),
  );
  if (svc && gone.length) await svc.from("push_subscriptions").delete().in("id", gone);
  if (svc && used.length) await svc.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).in("id", used);
  return { sent: used.length, removed: gone.length };
}

/** Called by the database (through /api/push/dispatch) with freshly inserted notification ids. */
export async function dispatchNotifications(ids: string[]) {
  const svc = createServiceClient();
  if (!svc || !pushConfigured() || !ids.length) return { sent: 0, removed: 0 };
  const { data: rows } = await svc.from("notifications").select("id, user_id, actor_id, type, post_id, ref_id, created_at").in("id", ids);
  const list = (rows ?? []) as Row[];
  if (!list.length) return { sent: 0, removed: 0 };

  const users = Array.from(new Set(list.map((r) => r.user_id)));
  const actors = Array.from(new Set(list.map((r) => r.actor_id).filter((x): x is string => Boolean(x))));
  const postIds = Array.from(new Set(list.map((r) => r.post_id).filter((x): x is string => Boolean(x))));
  const convIds = Array.from(new Set(list.filter((r) => r.type === "message" && r.ref_id).map((r) => r.ref_id as string)));
  const refsOf = (t: NotifType) => Array.from(new Set(list.filter((r) => r.type === t && r.ref_id).map((r) => r.ref_id as string)));
  const [alertIds, reminderIds, reportIds] = [refsOf("alert"), refsOf("reminder"), refsOf("report_update")];
  const [alertRes, reminderRes, reportRes] = await Promise.all([
    alertIds.length ? svc.from("commune_alerts").select("id, title").in("id", alertIds) : Promise.resolve({ data: [] }),
    reminderIds.length ? svc.from("document_reminders").select("id, doc_type, label, expires_on").in("id", reminderIds) : Promise.resolve({ data: [] }),
    reportIds.length ? svc.from("propositions").select("id, title, status, kind").in("id", reportIds) : Promise.resolve({ data: [] }),
  ]);
  const detail = new Map<string, (l: Lang) => string>();
  for (const a of (alertRes.data ?? []) as { id: string; title: string }[]) detail.set(a.id, () => a.title);
  for (const r of (reminderRes.data ?? []) as { id: string; doc_type: DocType; label: string | null; expires_on: string }[]) {
    detail.set(r.id, (l) => {
      const d = daysUntil(r.expires_on);
      const doc = (DOC_LABEL[r.doc_type] ?? DOC_LABEL.autre)[l] + (r.label ? ` (${r.label})` : "");
      if (d < 0) return l === "fr" ? `${doc} : expiré.` : `${doc}: expired.`;
      if (d === 0) return l === "fr" ? `${doc} : expire aujourd'hui.` : `${doc}: expires today.`;
      return l === "fr" ? `${doc} : expire dans ${d} jours.` : `${doc}: expires in ${d} days.`;
    });
  }
  for (const p of (reportRes.data ?? []) as { id: string; title: string; status: keyof typeof REPORT_STATUS; kind: string }[]) {
    detail.set(p.id, (l) => `${p.title} : ${(REPORT_STATUS[p.status] ?? REPORT_STATUS.nouvelle)[l]}`);
  }

  const [subsRes, recipRes, actorRes, postRes, prefRes, msgRes, unreadRes, convRes] = await Promise.all([
    svc.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", users),
    svc.from("profiles").select("id, lang").in("id", users),
    actors.length ? svc.from("profiles").select("id, display_name, handle, avatar_url").in("id", actors) : Promise.resolve({ data: [] }),
    postIds.length ? svc.from("posts").select("id, text, media").in("id", postIds) : Promise.resolve({ data: [] }),
    svc.from("notification_prefs").select("user_id, previews").in("user_id", users),
    // The newest message per conversation is the one that just arrived.
    convIds.length ? svc.from("messages").select("conversation_id, sender_id, text, media, created_at").in("conversation_id", convIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(convIds.length * 5) : Promise.resolve({ data: [] }),
    svc.from("notifications").select("user_id").in("user_id", users).is("read_at", null).neq("type", "message").limit(5000),
    // Unread conversations, counted like unread_counts() so the app icon matches the badges in the app.
    svc.from("conversation_members").select("user_id, last_read_at, conversations!inner(last_message_at)").in("user_id", users).not("conversations.last_message_at", "is", null).limit(5000),
  ]);

  const subs = (subsRes.data ?? []) as Sub[];
  const lang = new Map(((recipRes.data ?? []) as { id: string; lang: Lang }[]).map((p) => [p.id, p.lang]));
  const actor = new Map(((actorRes.data ?? []) as { id: string; display_name: string; handle: string; avatar_url: string | null }[]).map((p) => [p.id, p]));
  const post = new Map(((postRes.data ?? []) as { id: string; text: string }[]).map((p) => [p.id, p.text]));
  const postPhoto = new Map(((postRes.data ?? []) as { id: string; media: { type: string; url: string }[] | null }[]).map((p) => [p.id, (p.media ?? []).find((m) => m.type === "image")?.url ?? null]));
  const previews = new Map(((prefRes.data ?? []) as { user_id: string; previews: boolean }[]).map((p) => [p.user_id, p.previews]));
  const msgs = (msgRes.data ?? []) as { conversation_id: string; sender_id: string; text: string; media: unknown }[];
  const unread = new Map<string, number>();
  for (const r of (unreadRes.data ?? []) as { user_id: string }[]) unread.set(r.user_id, (unread.get(r.user_id) ?? 0) + 1);
  type ConvRow = { user_id: string; last_read_at: string | null; conversations: { last_message_at: string | null } | { last_message_at: string | null }[] | null };
  for (const r of (convRes.data ?? []) as ConvRow[]) {
    const c = Array.isArray(r.conversations) ? r.conversations[0] : r.conversations;
    if (c?.last_message_at && (!r.last_read_at || Date.parse(r.last_read_at) < Date.parse(c.last_message_at))) unread.set(r.user_id, (unread.get(r.user_id) ?? 0) + 1);
  }

  let sent = 0, removed = 0;
  for (const r of list) {
    const mine = subs.filter((s) => s.user_id === r.user_id);
    if (!mine.length) continue;
    const a = r.actor_id ? actor.get(r.actor_id) : undefined;
    const msg = r.type === "message" ? msgs.find((m) => m.conversation_id === r.ref_id && m.sender_id === r.actor_id) : undefined;
    const { title, body } = describe({
      type: r.type,
      actorName: a?.display_name ?? null,
      postText: r.post_id ? post.get(r.post_id) : null,
      messageText: msg ? messagePreview(msg.text, msg.media, lang.get(r.user_id) ?? "fr") || null : null,
      lang: lang.get(r.user_id) ?? "fr",
      previews: previews.get(r.user_id) ?? DEFAULT_PREFS.previews,
      detail: r.ref_id ? detail.get(r.ref_id)?.(lang.get(r.user_id) ?? "fr") ?? null : null,
    });
    const res = await sendTo(mine, {
      title,
      body,
      url: hrefFor({ type: r.type, post_id: r.post_id, ref_id: r.ref_id, actorHandle: a?.handle }),
      // Messages of one conversation replace each other; the rest stack.
      tag: r.type === "message" ? `conv-${r.ref_id}` : r.id,
      icon: a?.avatar_url || "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      ts: new Date(r.created_at).getTime(),
      type: r.type,
      // The app icon's count: unread notifications plus unread conversations (0 clears it).
      unread: unread.get(r.user_id) ?? 0,
      sender: a ? { id: r.actor_id!, name: a.display_name, avatar: a.avatar_url } : undefined,
      // A DM photo stays private (its link is signed); only a post's public photo is shown.
      image: r.post_id && (previews.get(r.user_id) ?? DEFAULT_PREFS.previews) ? postPhoto.get(r.post_id) ?? null : null,
    });
    sent += res.sent;
    removed += res.removed;
  }
  return { sent, removed };
}

/** "Send a test" button in Settings. */
export async function sendTestPush(userId: string, lang: Lang) {
  const svc = createServiceClient();
  if (!svc || !pushConfigured()) return { sent: 0, removed: 0, configured: false };
  const { data } = await svc.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").eq("user_id", userId);
  const res = await sendTo((data ?? []) as Sub[], {
    title: "POLITIQUE",
    body: lang === "fr" ? "Les notifications fonctionnent sur cet appareil." : "Notifications work on this device.",
    url: "/notifications",
    tag: "test",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    ts: Date.now(),
    type: "verification",
  });
  return { ...res, configured: true };
}

/**
 * Incoming call (or missed call) on a member's phones. Same tag for both, so "missed" replaces "ringing".
 * Respects the member's "messages on my devices" switch.
 */
export async function pushCall(userId: string, p: { title: string; body: string; url: string; tag: string; icon?: string | null; ringing: boolean; call?: CallInfo }) {
  const svc = createServiceClient();
  if (!svc || !pushConfigured()) return { sent: 0, removed: 0 };
  const [{ data: subs }, { data: pref }] = await Promise.all([
    svc.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").eq("user_id", userId),
    svc.from("notification_prefs").select("push").eq("user_id", userId).maybeSingle(),
  ]);
  if ((pref as { push?: Record<string, boolean> } | null)?.push?.messages === false) return { sent: 0, removed: 0 };
  return sendTo((subs ?? []) as Sub[], { title: p.title, body: p.body, url: p.url, tag: p.tag, icon: p.icon || "/icons/icon-192.png", badge: "/icons/badge-96.png", ts: Date.now(), type: p.ringing ? "call" : "message", call: p.call ? { ...p.call, ringing: p.ringing } : undefined });
}
