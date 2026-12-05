"use server";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { broadcast, callsConfigured, iceServers, inboxTopic } from "@/lib/calls";
import { callText } from "@/lib/call-i18n";
import { pushCall } from "@/lib/push";
import { allowed, getSettings } from "@/lib/settings";
import { createClient, createServiceClient, getViewer } from "@/lib/supabase/server";

type Fail = { ok: false; error: "unauthenticated" | "unavailable" | "forbidden" | "blocked" | "notFollowed" | "invalid" };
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
  const { data } = await supabase.from("conversation_members").select("user_id").eq("conversation_id", conversationId);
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
  await broadcast(inboxTopic(c.other.id), "cancel", { call_id: callId });
  // Missed: a "missed call" notification (and the apps stop ringing). Declined or busy: the apps
  // only stop ringing.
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

/** Relay credentials for the person answering. */
export async function answerIce(conversationId: string): Promise<{ ok: true; ice: RTCIceServer[] } | Fail> {
  const c = await check(conversationId);
  if (!c.ok) return c;
  const ice = await iceServers();
  if (!ice) return { ok: false, error: "unavailable" };
  return { ok: true, ice };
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
