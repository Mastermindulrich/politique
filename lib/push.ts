import webpush from "web-push";
import { createServiceClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { messagePreview } from "@/lib/dm-media";
import { eventText, type GroupEvent } from "@/lib/i18n-groups";
import { apnsConfigured, fcmConfigured, isLiveActivityEndpoint, LA_START, liveActivityPayload, NATIVE_PREFIX, sendLiveActivity, sendNative, type LiveCard } from "@/lib/native-push";
import { liveCardFor } from "@/lib/live-activity";
import { loadDetails } from "@/lib/notify-detail";
import { DEFAULT_PREFS, callsRing, describe, hrefFor, toPrefs, type Lang, type NotifType, type Prefs } from "@/lib/notify";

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
  /** A message in a group conversation. */
  group?: boolean;
  /** Calls only: lets the apps ring natively (and stop). `first` is the first ring of the call. */
  call?: CallInfo & { ringing: boolean };
  /** "X est en direct": also starts the live's card on iPhones that can show it (Live Activity). */
  live?: LiveCard;
};
export type CallInfo = { id: string; caller: string; video: boolean; first?: boolean; cancelOnly?: boolean; answered?: boolean };

/** Safari / iPhone web push (web.push.apple.com). */
export const isApple = (endpoint: string) => /^https:\/\/web\.push\.apple\.com\//.test(endpoint);
const URGENT: NotifType[] = ["message", "reply", "mention", "quote", "official_post", "interpellation_answer", "moderation", "verification", "alert", "live"];

/** Sends every subscription of a user one payload. Removes subscriptions the push service says are gone. */
async function sendTo(subs: Sub[], payload: PushPayload) {
  const svc = createServiceClient();
  const gone: string[] = [];
  const used: string[] = [];
  const call = payload.call;
  const voip = (s: Sub) => s.endpoint.startsWith(`${NATIVE_PREFIX}ios-voip/`);
  const hasVoip = subs.some(voip);
  // An iPhone that can show the live as a Live Activity gets the card with the sound and words of
  // the notification, so its ordinary "X est en direct" banner is left out (it would ring twice).
  const cards = payload.live ? subs.filter((s) => s.endpoint.startsWith(LA_START)) : [];
  let carded = false;
  if (payload.live && cards.length) {
    const p = liveActivityPayload("start", { viewers: 0, ended: false }, { card: payload.live, alert: { title: payload.title, body: payload.body } });
    const res = await Promise.all(cards.map((s) => sendLiveActivity(s.endpoint, p)));
    res.forEach((r, i) => (r === "ok" ? used.push(cards[i].id) : r === "gone" && gone.push(cards[i].id)));
    carded = res.includes("ok");
  }
  await Promise.all(
    subs.map(async (s) => {
      // Live Activity tokens only carry live cards (above, lib/live-activity.ts).
      if (isLiveActivityEndpoint(s.endpoint)) return;
      if (carded && s.endpoint.startsWith(`${NATIVE_PREFIX}ios/`)) return;
      // iPhone VoIP tokens are for calls only: one push to ring (CallKit), one to stop.
      if (voip(s) && (!call || (call.ringing && !call.first))) return;
      // That iPhone rings through CallKit, so no "incoming call" banner on top of it.
      if (call && hasVoip && s.endpoint.startsWith(`${NATIVE_PREFIX}ios/`) && (call.ringing || call.cancelOnly)) return;
      // "Stop ringing" only means something to the apps that ring natively.
      if (call?.cancelOnly && !voip(s) && !s.endpoint.startsWith(`${NATIVE_PREFIX}android/`)) return;
      // Answered on one device, so the others stop ringing. Android phones only: an iPhone shows every
      // VoIP push as a call, and one of these phones is the one talking.
      if (call?.answered && !s.endpoint.startsWith(`${NATIVE_PREFIX}android/`)) return;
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
          group: payload.group,
          // Android builds that draw their own notifications say so when they register (lib/native.ts).
          rich: s.auth === "native2",
          call: call ? { ...call, avatar: payload.icon?.startsWith("https://") ? payload.icon : null } : undefined,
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
          // Apple's push service answers 400 BadUrgency to "Urgency: normal" (every Safari and
          // iPhone home-screen subscriber lost prices, likes, follows...): it only takes "high" there.
          urgency: payload.type === "call" || URGENT.includes(payload.type) || isApple(s.endpoint) ? "high" : "normal",
          topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
          timeout: 8000,
        });
        used.push(s.id);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.id);
        // The push service's own reason (Apple: {"reason":"BadUrgency"}) says what to fix.
        else console.error("push failed", code, (e as Error).message, String((e as { body?: unknown }).body ?? "").slice(0, 200), new URL(s.endpoint).host);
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
  const detail = await loadDetails(svc, list);

  const [subsRes, recipRes, actorRes, postRes, prefRes, msgRes, unreadRes, convRes, groupRes] = await Promise.all([
    svc.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", users),
    svc.from("profiles").select("id, lang").in("id", users),
    actors.length ? svc.from("profiles").select("id, display_name, handle, avatar_url").in("id", actors) : Promise.resolve({ data: [] }),
    postIds.length ? svc.from("posts").select("id, text, media, sensitive, age_held").in("id", postIds) : Promise.resolve({ data: [] }),
    svc.from("notification_prefs").select("user_id, previews").in("user_id", users),
    // The newest message per conversation is the one that just arrived.
    convIds.length ? svc.from("messages").select("conversation_id, sender_id, text, media, created_at, kind, meta").in("conversation_id", convIds).is("deleted_at", null).order("created_at", { ascending: false }).limit(convIds.length * 5) : Promise.resolve({ data: [] }),
    // Whole lists, page by page (one request stops at 1,000 rows): badges must not undercount.
    readAll((from, to) => svc.from("notifications").select("user_id").in("user_id", users).is("read_at", null).neq("type", "message").order("id").range(from, to), { max: 20_000 }),
    // Unread conversations, counted like unread_counts() so the app icon matches the badges in the app.
    readAll((from, to) => svc.from("conversation_members").select("user_id, last_read_at, conversations!inner(last_message_at)").in("user_id", users).not("conversations.last_message_at", "is", null).order("conversation_id").order("user_id").range(from, to), { max: 20_000 }),
    // Groups: the notification is titled with the group, and says who wrote (WhatsApp's way).
    convIds.length ? svc.from("conversations").select("id, is_group, title").in("id", convIds).eq("is_group", true) : Promise.resolve({ data: [] }),
  ]);
  const groups = new Map(((groupRes.data ?? []) as { id: string; title: string | null }[]).map((c) => [c.id, c.title]));

  const subs = (subsRes.data ?? []) as Sub[];
  const lang = new Map(((recipRes.data ?? []) as { id: string; lang: Lang }[]).map((p) => [p.id, p.lang]));
  const actor = new Map(((actorRes.data ?? []) as { id: string; display_name: string; handle: string; avatar_url: string | null }[]).map((p) => [p.id, p]));
  const post = new Map(((postRes.data ?? []) as { id: string; text: string }[]).map((p) => [p.id, p.text]));
  const postPhoto = new Map(((postRes.data ?? []) as { id: string; media: { type: string; url: string }[] | null; sensitive: boolean; age_held: boolean }[]).map((p) => [p.id, (p.sensitive || p.age_held ? [] : (p.media ?? [])).find((m) => m.type === "image")?.url ?? null]));
  const previews = new Map(((prefRes.data ?? []) as { user_id: string; previews: boolean }[]).map((p) => [p.user_id, p.previews]));
  const msgs = (msgRes.data ?? []) as { conversation_id: string; sender_id: string; text: string; media: unknown; kind?: string; meta?: GroupEvent | null }[];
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
    const l = lang.get(r.user_id) ?? "fr";
    const showPreview = previews.get(r.user_id) ?? DEFAULT_PREFS.previews;
    const d = r.ref_id ? detail.get(r.ref_id) : undefined;
    const described = describe({
      type: r.type,
      actorName: a?.display_name ?? null,
      postText: r.post_id ? post.get(r.post_id) : null,
      messageText: msg ? messagePreview(msg.text, msg.media, l) || null : null,
      lang: l,
      previews: showPreview,
      detail: d ? (!showPreview && d.private ? d.private(l) : d.text(l)) : null,
      detailTitle: d?.title?.(l) ?? null,
    });
    let { title, body } = described;
    // A group: "Les voisins" over "Awa : On se voit samedi", or "Awa added you".
    if (r.type === "message" && r.ref_id && groups.has(r.ref_id)) {
      const name = a?.display_name ?? "";
      title = groups.get(r.ref_id) || (l === "en" ? "Group" : "Groupe");
      body = msg?.kind === "system"
        ? eventText(msg.meta, name, l, r.user_id, msg.sender_id)
        : `${name.split(" ")[0]} : ${body}`;
    }
    const res = await sendTo(mine, {
      title,
      body,
      url: hrefFor({ type: r.type, post_id: r.post_id, ref_id: r.ref_id, actorHandle: a?.handle, refHref: d?.href }),
      // Messages of one conversation replace each other; so do a week's pharmacies and a month's prices.
      tag: r.type === "message" ? `conv-${r.ref_id}` : r.type === "pharmacy" || r.type === "price" ? r.type : r.id,
      icon: a?.avatar_url || "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      ts: new Date(r.created_at).getTime(),
      type: r.type,
      // The app icon's count: unread notifications plus unread conversations (0 clears it).
      unread: unread.get(r.user_id) ?? 0,
      sender: a ? { id: r.actor_id!, name: a.display_name, avatar: a.avatar_url } : undefined,
      // A DM photo stays private (its link is signed); only a post's public photo is shown.
      image: r.post_id && (previews.get(r.user_id) ?? DEFAULT_PREFS.previews) ? postPhoto.get(r.post_id) ?? null : null,
      group: r.type === "message" && Boolean(r.ref_id && groups.has(r.ref_id)),
      live: r.type === "live" && r.post_id && a && mine.some((s) => s.endpoint.startsWith(LA_START)) ? (await liveCardFor(svc, r.post_id, post.get(r.post_id) ?? "", { name: a.display_name, handle: a.handle })) ?? undefined : undefined,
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
 * Respects the member's "Calls" switch, and quiet hours or a pause unless they let calls through.
 * "Stop ringing" always goes out: a phone must never keep ringing.
 */
export async function pushCall(userId: string, p: { title: string; body: string; url: string; tag: string; icon?: string | null; ringing: boolean; call?: CallInfo }) {
  const svc = createServiceClient();
  if (!svc || !pushConfigured()) return { sent: 0, removed: 0 };
  const [{ data: subs }, { data: pref }] = await Promise.all([
    svc.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").eq("user_id", userId),
    // "*": works before and after migration 0029 added options and paused_until.
    svc.from("notification_prefs").select("*").eq("user_id", userId).maybeSingle(),
  ]);
  if (!p.call?.cancelOnly && pref && !callAllowed(toPrefs(pref as Partial<Prefs>))) return { sent: 0, removed: 0 };
  return sendTo((subs ?? []) as Sub[], { title: p.title, body: p.body, url: p.url, tag: p.tag, icon: p.icon || "/icons/icon-192.png", badge: "/icons/badge-96.png", ts: Date.now(), type: p.ringing ? "call" : "message", call: p.call ? { ...p.call, ringing: p.ringing } : undefined });
}

/** One member's own Android phones stop ringing for a call dealt with on another device. */
export function silenceOwnPhones(userId: string, callId: string) {
  return pushCall(userId, { title: "", body: "", url: "/messages", tag: `call-${callId}`, ringing: false, call: { id: callId, caller: "", video: false, cancelOnly: true, answered: true } });
}

/** Quiet hours (Abidjan time, UTC+0) or a pause in progress. Mirrors notif_push_ok() in the database. */
export function isHeld(p: Prefs, now = new Date()) {
  if (p.paused_until && Date.parse(p.paused_until) > now.getTime()) return true;
  const { quiet_start: a, quiet_end: b } = p;
  if (a === null || b === null || a === b) return false;
  const h = now.getUTCHours();
  return a < b ? h >= a && h < b : h >= a || h < b;
}

export function callAllowed(p: Prefs, now = new Date()) {
  if (!callsRing(p)) return false;
  return !isHeld(p, now) || (p.options.quiet_allow?.calls ?? true);
}
