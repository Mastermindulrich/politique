"use server";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { broadcast, callsConfigured, iceServers, inboxTopic } from "@/lib/calls";
import { callText } from "@/lib/call-i18n";
import { pushCall, silenceOwnPhones } from "@/lib/push";
import { withinLimits } from "@/lib/rate-limit";
import { allowed, getSettings } from "@/lib/settings";
import { createClient, createServiceClient, getViewerNotActing as getViewer } from "@/lib/supabase/server";

type Fail = { ok: false; error: "unauthenticated" | "unavailable" | "forbidden" | "blocked" | "notFollowed" | "invalid" | "over" };
export type Peer = { id: string; display_name: string; handle: string; avatar_url: string | null };
export type StartedCall = { ok: true; callId: string; ice: RTCIceServer[]; peer: Peer };

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Checks that the viewer may call in this conversation and returns the other member.
 * Calls are one-to-one: the conversation must have exactly two members, nobody blocked.
 *
 * `ringing`: the viewer is the one placing the call. A member can only be called by someone they
 * follow (Ulrich, 2026-12-04); anyone can still send them a message. Checked here, on the server,
 * so hiding a button is never what keeps a stranger from ringing someone's phone.
 */
async function check(conversationId: string, ringing = false) {
  if (!UUID.test(conversationId)) return { ok: false, error: "invalid" } as Fail;
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" } as Fail;
  if (!callsConfigured()) return { ok: false, error: "unavailable" } as Fail;
  const settings = await getSettings();
  if (!allowed(settings, "messages", Boolean(viewer.is_admin || viewer.is_owner))) return { ok: false, error: "unavailable" } as Fail;
  if (viewer.suspended_until && new Date(viewer.suspended_until) > new Date()) return { ok: false, error: "forbidden" } as Fail;
  // Row level security only lets members read a conversation's member list.
  const supabase = await createClient();
  const { data } = await supabase.from("conversation_members").select("user_id").eq("conversation_id", conversationId).is("left_at", null);
  const ids = ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
  if (ids.length !== 2 || !ids.includes(viewer.id)) return { ok: false, error: "forbidden" } as Fail;
  const otherId = ids.find((x) => x !== viewer.id)!;
  const { data: prof } = await supabase.from("profiles").select("id, display_name, handle, avatar_url, lang, deleted_at").eq("id", otherId).maybeSingle();
  const other = prof as (Peer & { lang: "fr" | "en"; deleted_at: string | null }) | null;
  if (!other || other.deleted_at) return { ok: false, error: "forbidden" } as Fail;
  const svc = createServiceClient();
  if (svc) {
    const { data: blocked } = await svc.rpc("is_blocked_between", { a: viewer.id, b: other.id });
    if (blocked) return { ok: false, error: "blocked" } as Fail;
  }
  if (ringing) {
    // Fails closed: without the service client we cannot see the other member's follows.
    if (!svc) return { ok: false, error: "unavailable" } as Fail;
    const { data: follows } = await svc.from("follows").select("follower_id").eq("follower_id", other.id).eq("followee_id", viewer.id).maybeSingle();
    if (!follows) return { ok: false, error: "notFollowed" } as Fail;
  }
  const me: Peer = { id: viewer.id, display_name: viewer.display_name, handle: viewer.handle, avatar_url: viewer.avatar_url };
  return { ok: true as const, viewer: me, other };
}

function ringPayload(callId: string, conversationId: string, video: boolean, from: Peer) {
  return { call_id: callId, conversation_id: conversationId, video, from, at: Date.now() };
}

/** Starts a call: relay credentials for the caller, and the other member's phones start ringing. */
export async function startCall(conversationId: string, video: boolean): Promise<StartedCall | Fail> {
  const c = await check(conversationId, true);
  if (!c.ok) return c;
  const ice = await iceServers();
  if (!ice) return { ok: false, error: "unavailable" };
  const callId = randomUUID();
  await broadcast(inboxTopic(c.other.id), "ring", ringPayload(callId, conversationId, Boolean(video), c.viewer));
  const t = callText(c.other.lang);
  // The first ring is the only push an iPhone's CallKit hears, so it must not be lost: a promise
  // left running after the response is not guaranteed to finish on Vercel. after() keeps the
  // function alive until it is sent, without making the caller wait for Apple and Google.
  const first = () => pushCall(c.other.id, {
    title: video ? t.pushVideo(c.viewer.display_name) : t.pushVoice(c.viewer.display_name),
    body: t.pushTap,
    url: `/messages/${conversationId}`,
    tag: `call-${callId}`,
    icon: c.viewer.avatar_url,
    ringing: true,
    call: { id: callId, caller: c.viewer.display_name, video: Boolean(video), first: true },
  }).catch((e) => console.error("call push failed", (e as Error).message));
  after(first);
  // Usage counters for the owner's command center: a random id, voice or video, and the time.
  // Nobody's id is stored, so who called whom can never come out of it.
  after(() => recordCallStart(callId, Boolean(video)));
  return { ok: true, callId, ice, peer: { id: c.other.id, display_name: c.other.display_name, handle: c.other.handle, avatar_url: c.other.avatar_url } };
}

/**
 * Rings again while the call is unanswered, so a phone that opens the app from the notification
 * still sees the incoming call. With `push`, the phone's notification is sent again too: each one
 * replaces the last and plays the notification sound, which is the closest a website gets to
 * "ringing" on a locked phone.
 */
export async function ringAgain(callId: string, conversationId: string, video: boolean, push = false) {
  if (!UUID.test(callId)) return { ok: false };
  const c = await check(conversationId, true);
  if (!c.ok) return { ok: false };
  await broadcast(inboxTopic(c.other.id), "ring", ringPayload(callId, conversationId, Boolean(video), c.viewer));
  if (push) {
    const t = callText(c.other.lang);
    await pushCall(c.other.id, {
      title: video ? t.pushVideo(c.viewer.display_name) : t.pushVoice(c.viewer.display_name),
      body: t.pushTap,
      url: `/messages/${conversationId}`,
      tag: `call-${callId}`,
      icon: c.viewer.avatar_url,
      ringing: true,
      call: { id: callId, caller: c.viewer.display_name, video: Boolean(video) },
    }).catch(() => {});
  }
  return { ok: true };
}

/** The caller gave up or nobody answered: stop the ringing everywhere and leave a "missed call" notification. */
export async function endRing(callId: string, conversationId: string, missed: boolean) {
  if (!UUID.test(callId)) return { ok: false };
  const c = await check(conversationId);
  if (!c.ok) return { ok: false };
  if (!(await withinLimits(["end-ring", c.viewer.id, 30, 600]))) return { ok: false };
  await broadcast(inboxTopic(c.other.id), "cancel", { call_id: callId });
  // Missed: a "missed call" notification (and the apps stop ringing). Declined or busy: the apps
  // only stop ringing. A missed call is only announced for someone who could ring in the first
  // place (the member follows them, as in startRing): calling this action directly must not be a
  // way around that rule to send notifications to a stranger.
  if (missed) {
    const svc = createServiceClient();
    const { data: follows } = svc
      ? await svc.from("follows").select("follower_id").eq("follower_id", c.other.id).eq("followee_id", c.viewer.id).maybeSingle()
      : { data: null };
    if (!follows) missed = false;
  }
  const t = callText(c.other.lang);
  await pushCall(c.other.id, {
    title: t.missedFrom(c.viewer.display_name),
    body: t.pushMissed,
    url: `/messages/${conversationId}`,
    tag: `call-${callId}`,
    icon: c.viewer.avatar_url,
    ringing: false,
    call: { id: callId, caller: c.viewer.display_name, video: false, cancelOnly: !missed },
  }).catch(() => {});
  return { ok: true };
}

/**
 * The other member answered on one device (their computer, say): their Android phones stop ringing,
 * as with WhatsApp. An open page already hears it on the call's channel ("taken"); a phone ringing
 * with the app closed only hears a push, and rang on for up to 50 seconds after the call was taken.
 */
export async function stopOtherPhones(callId: string, conversationId: string) {
  if (!UUID.test(callId)) return { ok: false };
  const c = await check(conversationId);
  if (!c.ok) return { ok: false };
  if (!(await withinLimits(["end-ring", c.viewer.id, 30, 600]))) return { ok: false };
  await pushCall(c.other.id, {
    title: "", body: "", url: `/messages/${conversationId}`, tag: `call-${callId}`, ringing: false,
    call: { id: callId, caller: c.viewer.display_name, video: false, cancelOnly: true, answered: true },
  }).catch(() => {});
  return { ok: true };
}

/**
 * Group calls: I joined, or said no, on one device, so my other devices stop ringing, as with
 * WhatsApp. In a call between two the caller's page does it (stopOtherPhones, endRing); a group has
 * no such page. `declined`: my other open pages close too (when I join they hear it on the call's channel).
 * Only ever reaches the viewer's own devices.
 */
export async function stopMyPhones(callId: string, declined: boolean) {
  if (typeof callId !== "string" || !UUID.test(callId)) return { ok: false };
  const viewer = await getViewer();
  if (!viewer) return { ok: false };
  if (!(await withinLimits(["end-ring", viewer.id, 30, 600]))) return { ok: false };
  if (declined === true) await broadcast(inboxTopic(viewer.id), "cancel", { call_id: callId });
  await silenceOwnPhones(viewer.id, callId).catch(() => {});
  return { ok: true };
}

/** Relay credentials for the person answering. */
export async function answerIce(conversationId: string, callId?: string): Promise<{ ok: true; ice: RTCIceServer[] } | Fail> {
  const c = await check(conversationId);
  if (!c.ok) return c;
  const [ice, over] = await Promise.all([iceServers(), callId ? callOver(callId) : false]);
  // The caller has already gone: say so at once instead of "connecting" to nobody.
  if (over) return { ok: false, error: "over" };
  if (!ice) return { ok: false, error: "unavailable" };
  return { ok: true, ice };
}

/**
 * Has this call ended? "Cancel" is a single broadcast: a phone that was off the network at that moment
 * rang on, and answering led nowhere. The phone that still rings asks here. Unknown counts as "no".
 */
export async function callOver(callId: string): Promise<boolean> {
  if (typeof callId !== "string" || !UUID.test(callId)) return false;
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc) return false;
  const { data } = await svc.from("call_stats").select("ended_at").eq("id", callId).maybeSingle();
  return Boolean((data as { ended_at: string | null } | null)?.ended_at);
}

async function recordCallStart(callId: string, video: boolean) {
  const svc = createServiceClient();
  if (!svc) return;
  const { error } = await svc.from("call_stats").insert({ id: callId, video });
  if (error && !/call_stats/.test(error.message)) console.error("call stats", error.message);
}

const OUTCOMES = {
  ended: "cancelled", declined: "declined", busy: "busy", noAnswer: "missed", failed: "failed", unavailable: "failed",
  blocked: "failed", notFollowed: "failed", micDenied: "failed", noDevice: "failed", unsupported: "failed", answeredElsewhere: null,
} as const;

/**
 * How a call ended, for the usage counters: either side reports, the row only ever moves forward
 * (an answered call stays answered, the longest duration wins). Only calls started through
 * startCall have a row, and their ids are random, so nobody can add or rename calls.
 */
export async function reportCallEnd(callId: string, reason: string, seconds: number) {
  if (!UUID.test(callId)) return;
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc) return;
  const s = Number.isFinite(seconds) ? Math.max(0, Math.min(86_400, Math.round(seconds))) : 0;
  const { data } = await svc.from("call_stats").select("outcome, answered_at, duration_s, started_at").eq("id", callId).maybeSingle();
  const row = data as { outcome: string; answered_at: string | null; duration_s: number | null; started_at: string } | null;
  if (!row || Date.now() - new Date(row.started_at).getTime() > 6 * 3_600_000) return;
  const now = new Date().toISOString();
  if (s > 0) {
    await svc.from("call_stats").update({
      outcome: "answered",
      answered_at: row.answered_at ?? new Date(Date.now() - s * 1000).toISOString(),
      ended_at: now,
      duration_s: Math.max(s, row.duration_s ?? 0),
    }).eq("id", callId);
    return;
  }
  const outcome = OUTCOMES[reason as keyof typeof OUTCOMES];
  if (!outcome || row.outcome !== "ringing") return;
  await svc.from("call_stats").update({ outcome, ended_at: now }).eq("id", callId);
}

// ---------------------------------------------------------------------------------------------
// Group calls (lib/group-call.ts): up to 8 people, every phone linked to every other through the
// TURN relay. A group call starts from a group conversation (all its members ring), or grows from
// any call with "Add someone" (that person must follow the one adding them, as for any call).
// ---------------------------------------------------------------------------------------------

const GROUP_MAX = 8;
export type GroupRing = { title: string | null; size: number };
export type StartedGroup = { ok: true; callId: string; ice: RTCIceServer[]; title: string | null; invited: Peer[] };
type Member = Peer & { lang: "fr" | "en" };

/** The viewer, if they may use calls at all right now. */
async function gate() {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" } as Fail;
  if (!callsConfigured()) return { ok: false, error: "unavailable" } as Fail;
  const settings = await getSettings();
  if (!allowed(settings, "messages", Boolean(viewer.is_admin || viewer.is_owner))) return { ok: false, error: "unavailable" } as Fail;
  if (viewer.suspended_until && new Date(viewer.suspended_until) > new Date()) return { ok: false, error: "forbidden" } as Fail;
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" } as Fail;
  const me: Peer = { id: viewer.id, display_name: viewer.display_name, handle: viewer.handle, avatar_url: viewer.avatar_url };
  return { ok: true as const, me, svc };
}

/** A group conversation's other members the viewer may ring (not deleted, not blocked either way). */
async function groupMembers(conversationId: string) {
  if (!UUID.test(conversationId)) return { ok: false, error: "invalid" } as Fail;
  const g = await gate();
  if (!g.ok) return g;
  const supabase = await createClient();
  const { data: conv } = await supabase.from("conversations").select("id, is_group, title").eq("id", conversationId).maybeSingle();
  const c = conv as { id: string; is_group: boolean; title: string | null } | null;
  if (!c || !c.is_group) return { ok: false, error: "forbidden" } as Fail;
  const { data } = await supabase.from("conversation_members").select("user_id").eq("conversation_id", conversationId).is("left_at", null);
  const ids = ((data ?? []) as { user_id: string }[]).map((r) => r.user_id);
  if (!ids.includes(g.me.id)) return { ok: false, error: "forbidden" } as Fail;
  const others = ids.filter((x) => x !== g.me.id).slice(0, 64);
  const { data: profs } = await g.svc.from("profiles").select("id, display_name, handle, avatar_url, lang, deleted_at").in("id", others);
  const members: Member[] = [];
  for (const p of (profs ?? []) as (Member & { deleted_at: string | null })[]) {
    if (p.deleted_at) continue;
    const { data: blocked } = await g.svc.rpc("is_blocked_between", { a: g.me.id, b: p.id });
    if (!blocked) members.push({ id: p.id, display_name: p.display_name, handle: p.handle, avatar_url: p.avatar_url, lang: p.lang });
  }
  return { ok: true as const, me: g.me, svc: g.svc, title: c.title, members: members.slice(0, GROUP_MAX - 1) };
}

function groupPayload(callId: string, conversationId: string | null, video: boolean, from: Peer, group: GroupRing) {
  return { call_id: callId, conversation_id: conversationId, video, from, group, at: Date.now() };
}

async function ringMember(m: Member, callId: string, conversationId: string | null, video: boolean, from: Peer, group: GroupRing, first: boolean) {
  await broadcast(inboxTopic(m.id), "ring", groupPayload(callId, conversationId, video, from, group));
  const t = callText(m.lang);
  await pushCall(m.id, {
    title: t.pushGroup(from.display_name, group.title),
    body: t.pushTap,
    url: conversationId ? `/messages/${conversationId}` : "/messages",
    tag: `call-${callId}`,
    icon: from.avatar_url,
    ringing: true,
    call: { id: callId, caller: group.title ? `${from.display_name} · ${group.title}` : from.display_name, video, first },
  }).catch(() => {});
}

/** Starts a group call from a group conversation: every member's phones ring. */
export async function startGroupCall(conversationId: string, video: boolean): Promise<StartedGroup | Fail> {
  const g = await groupMembers(conversationId);
  if (!g.ok) return g;
  if (!g.members.length) return { ok: false, error: "forbidden" };
  const ice = await iceServers();
  if (!ice) return { ok: false, error: "unavailable" };
  const callId = randomUUID();
  const ring: GroupRing = { title: g.title, size: g.members.length + 1 };
  after(() => Promise.all(g.members.map((m) => ringMember(m, callId, conversationId, Boolean(video), g.me, ring, true))));
  after(() => recordCallStart(callId, Boolean(video)));
  return { ok: true, callId, ice, title: g.title, invited: g.members.map(({ lang: _l, ...p }) => p) };
}

/** Rings again the members who have not joined yet (with `push`: their notification too). */
export async function ringGroupAgain(callId: string, conversationId: string, video: boolean, joined: string[], push = false) {
  if (!UUID.test(callId)) return { ok: false };
  const g = await groupMembers(conversationId);
  if (!g.ok) return { ok: false };
  const ring: GroupRing = { title: g.title, size: g.members.length + 1 };
  const left = g.members.filter((m) => !joined.includes(m.id));
  await Promise.all(left.map(async (m) => {
    if (push) await ringMember(m, callId, conversationId, Boolean(video), g.me, ring, false);
    else await broadcast(inboxTopic(m.id), "ring", groupPayload(callId, conversationId, Boolean(video), g.me, ring));
  }));
  return { ok: true };
}

/** Stops the ringing of group members who never answered (the call ended or everyone left). */
export async function endGroupRing(callId: string, conversationId: string | null, userIds: string[]) {
  if (!UUID.test(callId)) return { ok: false };
  const g = await gate();
  if (!g.ok) return { ok: false };
  // Only people the viewer could ring: members of that group conversation, or their own invitees.
  let allowedIds: string[] = [];
  if (conversationId) {
    const m = await groupMembers(conversationId);
    if (m.ok) allowedIds = m.members.map((x) => x.id);
  }
  const ids = userIds.filter((u) => UUID.test(u)).slice(0, GROUP_MAX);
  for (const id of ids) {
    if (!allowedIds.includes(id)) {
      const { data: f } = await g.svc.from("follows").select("follower_id").eq("follower_id", id).eq("followee_id", g.me.id).maybeSingle();
      if (!f) continue;
    }
    await broadcast(inboxTopic(id), "cancel", { call_id: callId });
    await pushCall(id, { title: "", body: "", url: "/messages", tag: `call-${callId}`, ringing: false, call: { id: callId, caller: g.me.display_name, video: false, cancelOnly: true } }).catch(() => {});
  }
  return { ok: true };
}

/**
 * Rings one more person into a call (the "Add someone" button). They must follow the viewer and
 * neither may have blocked the other: the same rule as starting a call with them.
 */
export async function inviteToCall(callId: string, userId: string, video: boolean, conversationId: string | null, title: string | null, size: number): Promise<{ ok: true; peer: Peer } | Fail> {
  if (!UUID.test(callId) || !UUID.test(userId)) return { ok: false, error: "invalid" };
  const g = await gate();
  if (!g.ok) return g;
  if (userId === g.me.id) return { ok: false, error: "invalid" };
  const { data: prof } = await g.svc.from("profiles").select("id, display_name, handle, avatar_url, lang, deleted_at").eq("id", userId).maybeSingle();
  const p = prof as (Member & { deleted_at: string | null }) | null;
  if (!p || p.deleted_at) return { ok: false, error: "forbidden" };
  const { data: blocked } = await g.svc.rpc("is_blocked_between", { a: g.me.id, b: p.id });
  if (blocked) return { ok: false, error: "blocked" };
  const { data: follows } = await g.svc.from("follows").select("follower_id").eq("follower_id", p.id).eq("followee_id", g.me.id).maybeSingle();
  if (!follows) return { ok: false, error: "notFollowed" };
  // A group conversation is only passed along when the viewer is in it.
  let conv: string | null = null;
  if (conversationId && UUID.test(conversationId)) {
    const supabase = await createClient();
    const { data } = await supabase.from("conversation_members").select("user_id").eq("conversation_id", conversationId).eq("user_id", g.me.id).is("left_at", null).maybeSingle();
    if (data) conv = conversationId;
  }
  const ring: GroupRing = { title: title ? title.slice(0, 60) : null, size: Math.max(2, Math.min(GROUP_MAX, Math.round(size) || 2)) };
  await ringMember({ id: p.id, display_name: p.display_name, handle: p.handle, avatar_url: p.avatar_url, lang: p.lang }, callId, conv, Boolean(video), g.me, ring, true);
  return { ok: true, peer: { id: p.id, display_name: p.display_name, handle: p.handle, avatar_url: p.avatar_url } };
}

/** Relay credentials for anyone joining a group call (or turning a call into one). */
export async function groupIce(): Promise<{ ok: true; ice: RTCIceServer[]; callId: string } | Fail> {
  const g = await gate();
  if (!g.ok) return g;
  const ice = await iceServers();
  if (!ice) return { ok: false, error: "unavailable" };
  return { ok: true, ice, callId: randomUUID() };
}

/** People the viewer can add to a call: those who follow them, best matches first. */
export async function callableContacts(q: string): Promise<Peer[]> {
  const g = await gate();
  if (!g.ok) return [];
  const { data: rows } = await g.svc.from("follows").select("follower_id").eq("followee_id", g.me.id).limit(500);
  const ids = ((rows ?? []) as { follower_id: string }[]).map((r) => r.follower_id);
  if (!ids.length) return [];
  let query = g.svc.from("profiles").select("id, display_name, handle, avatar_url").in("id", ids).is("deleted_at", null).order("display_name").limit(30);
  const term = q.trim().replace(/[%_,()]/g, " ").slice(0, 40);
  if (term) query = query.or(`display_name.ilike.%${term}%,handle.ilike.%${term}%`);
  const { data } = await query;
  return (data ?? []) as Peer[];
}
