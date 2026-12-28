import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { broadcast } from "@/lib/calls";
import { closeTracks, hostTopic, KBPS, liveIce, livesConfigured, LIVE_MAX_GUESTS, LIVE_MAX_SECONDS, LIVE_SILENCE_MS, newSession, prefer, publish, renegotiate, subscribe, tellRoom, ticketFor, ticketOk, viewerKey, type Pull, type Sdp } from "@/lib/live";
import { endLiveCards, updateLiveCards } from "@/lib/live-activity";
import { clientNetwork, withinLimits } from "@/lib/rate-limit";
import { allowed, getSettings } from "@/lib/settings";
import { isTeen } from "@/lib/age";
import { createClient, createServiceClient, getViewerNotActing as getViewer, getViewerPrivate } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";

/**
 * Live video: what the phones ask the server. See lib/live.ts for how the picture travels.
 *
 * Phones reach these through one address, POST /api/live (app/api/live/route.ts, called from
 * lib/live-api.ts), not through Next.js server actions, for two reasons. A server action only
 * exists in the build that made the page: each time the site is updated, phones that opened the
 * room before would get "action not found", and a live running at that moment would be cut for
 * everyone. And a page sends its server actions one after the other: one slow request would
 * hold back the streamer's "still here" behind it. An address stays the same across updates and
 * requests to it travel side by side.
 *
 * Going live is two steps, so the post (and the "X est en direct" push to followers) only
 * exists once the camera is really on its way to Cloudflare:
 *   1. prepareLive: checks, and the network settings the phone needs to reach Cloudflare.
 *   2. goLive: publishes the camera and microphone, then creates the live and its post.
 * Watching is also two steps: syncLive (Cloudflare offers the tracks) and answerLive.
 * A guest does both: they keep watching the others, and publish like the streamer (joinStage).
 *
 * Nothing a phone says is trusted: who is on screen, who is watching, who wrote a comment are
 * all decided here and stored by the server.
 */

type Svc = NonNullable<ReturnType<typeof createServiceClient>>;
export type LiveError = "unauthenticated" | "unavailable" | "forbidden" | "suspended" | "cap" | "limit" | "ended" | "blocked" | "invalid" | "failed" | "full" | "words" | "adults_only" | "not_available";
type Fail = { ok: false; error: LiveError };

const UUID = /^[0-9a-f-]{36}$/i;
const VID = /^[a-z0-9]{8,40}$/;
const sdpSchema = z.object({ type: z.enum(["offer", "answer"]), sdp: z.string().min(10).max(80_000) });
const tracksSchema = z.array(z.object({ mid: z.string().min(1).max(10), kind: z.enum(["video", "audio"]) })).min(1).max(2);

export type LivePerson = Pick<Profile, "id" | "handle" | "display_name" | "avatar_url" | "verified" | "account_type" | "is_owner">;
/** Who is on screen, the streamer first. */
export type Stage = { uid: string; role: "host" | "guest"; person: LivePerson }[];
export type LiveRole = "host" | "guest" | "invited" | "requested" | "viewer";
export type LiveState = { status: "live" | "ended"; viewers: number; version: number; stage: Stage; me: LiveRole; startedAt: string };
/** The server did not answer in a way that says anything about the live (not signed in for a moment, database slow): ask again. */
type Unsure = { status: "unsure" };
/** What the room needs to show a comment: the words and who wrote them. */
export type LiveComment = { id: number; text: string; at: string; user: LivePerson };
/** A track a phone receives: the mid it arrives on, whose it is, and which version was asked for. */
export type Incoming = { mid: string; name: string; uid: string; kind: "video" | "audio"; rid?: "a" | "b" };

const PERSON = "id, handle, display_name, avatar_url, verified, account_type, is_owner";
const staffOf = (v: Pick<Profile, "is_admin" | "is_owner" | "is_moderator">) => Boolean(v.is_admin || v.is_owner || v.is_moderator);
const suspended = (v: Pick<Profile, "suspended_until">) => Boolean(v.suspended_until && new Date(v.suspended_until) > new Date());
const monthKey = () => new Date().toISOString().slice(0, 7) + "-01";

type Tracks = { video?: string; audio?: string; mids?: Record<string, string> };
type LiveRow = { id: string; author_id: string; post_id: string | null; status: "live" | "ended"; started_at: string; last_beat: string; viewers_now: number; lineup_version: number; sfu_session: string; sfu_tracks: Tracks };
type GuestRow = { user_id: string; status: "requested" | "invited" | "live" | "left"; joined_at: string | null; sfu_session: string | null; sfu_tracks: Tracks };
const quiet = (live: Pick<LiveRow, "last_beat">) => Date.now() - Date.parse(live.last_beat) > LIVE_SILENCE_MS;

/**
 * One live, or null when there is none. Throws when the database could not be asked: "we do not
 * know" must never be taken for "this live is over" (the phone gets no answer and asks again).
 */
async function liveRow(svc: Svc, liveId: string) {
  const { data, error } = await svc.from("lives").select("id, author_id, post_id, status, started_at, last_beat, viewers_now, lineup_version, sfu_session, sfu_tracks").eq("id", liveId).maybeSingle();
  if (error) throw new Error(`live read: ${error.message}`);
  return data as LiveRow | null;
}

async function guestRows(svc: Svc, liveId: string, statuses: GuestRow["status"][]) {
  const { data } = await svc.from("live_guests").select("user_id, status, joined_at, sfu_session, sfu_tracks").eq("live_id", liveId).in("status", statuses).order("joined_at", { ascending: true, nullsFirst: false });
  return (data ?? []) as GuestRow[];
}

async function people(svc: Svc, ids: string[]) {
  if (!ids.length) return new Map<string, LivePerson>();
  const { data } = await svc.from("profiles").select(PERSON).in("id", ids);
  return new Map(((data ?? []) as LivePerson[]).map((p) => [p.id, p]));
}

async function blockedBetween(svc: Svc, a: string, b: string) {
  if (a === b) return false;
  const { data } = await svc.from("blocks").select("blocker_id").or(`and(blocker_id.eq.${a},blocked_id.eq.${b}),and(blocker_id.eq.${b},blocked_id.eq.${a})`).limit(1);
  return Boolean(data?.length);
}

/** GB sent to viewers this month (estimate from watch time and what each viewer was being sent). */
async function usedGb(svc: Svc) {
  const { data } = await svc.from("live_usage").select("megabytes").eq("month", monthKey()).maybeSingle();
  return Number((data as { megabytes?: number } | null)?.megabytes ?? 0) / 1000;
}

/** The room as everyone may see it, and what the asker is in it. */
async function stateOf(svc: Svc, live: LiveRow, viewerId: string | null): Promise<LiveState> {
  const guests = live.status === "live" ? await guestRows(svc, live.id, ["live", "invited", "requested"]) : [];
  const on = guests.filter((g) => g.status === "live");
  const who = await people(svc, [live.author_id, ...on.map((g) => g.user_id)]);
  const stage: Stage = [live.author_id, ...on.map((g) => g.user_id)]
    .filter((id) => who.has(id))
    .map((id, i) => ({ uid: id, role: i === 0 ? "host" : "guest", person: who.get(id)! }));
  const mine = viewerId ? guests.find((g) => g.user_id === viewerId) : undefined;
  const me: LiveRole = viewerId === live.author_id ? "host" : mine?.status === "live" ? "guest" : mine?.status === "invited" ? "invited" : mine?.status === "requested" ? "requested" : "viewer";
  return { status: live.status, viewers: live.viewers_now, version: live.lineup_version, stage, me, startedAt: live.started_at };
}

async function announce(svc: Svc, liveId: string, extra: Record<string, unknown> = {}) {
  const { data } = await svc.from("lives").select("status, viewers_now, lineup_version").eq("id", liveId).maybeSingle();
  const l = data as { status: string; viewers_now: number; lineup_version: number } | null;
  if (l) await tellRoom(liveId, "state", { s: l.status, n: l.viewers_now, v: l.lineup_version, ...extra });
}

// ---------------------------------------------------------------------------
// Going live
// ---------------------------------------------------------------------------

/** Whether going live is open to this member right now, and the best picture height. */
export async function liveAvailability(): Promise<{ ok: true; maxHeight: 720 | 1080 } | Fail> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  if (!livesConfigured()) return { ok: false, error: "unavailable" };
  const settings = await getSettings();
  const staff = Boolean(viewer.is_admin || viewer.is_owner);
  if (!allowed(settings, "lives", staff) || !allowed(settings, "posting", staff)) return { ok: false, error: "unavailable" };
  if (suspended(viewer)) return { ok: false, error: "suspended" };
  // Kept for adults (0036; the database refuses the row too).
  if (isTeen(await getViewerPrivate())) return { ok: false, error: "adults_only" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" };
  const cap = settings.live_limits.monthly_gb;
  if (cap > 0 && !staff && (await usedGb(svc)) >= cap) return { ok: false, error: "cap" };
  return { ok: true, maxHeight: settings.live_limits.max_height };
}

/** Step 1 of going live (and of coming on screen as a guest): how to reach Cloudflare. */
export async function prepareLive(): Promise<{ ok: true; ice: RTCIceServer[]; maxHeight: 720 | 1080 } | Fail> {
  const can = await liveAvailability();
  if (!can.ok) return can;
  return { ok: true, ice: await liveIce(), maxHeight: can.maxHeight };
}

/** Publishes a phone's camera and microphone on a new Cloudflare session. */
async function publishCamera(offer: Sdp, tracks: z.infer<typeof tracksSchema>) {
  const sessionId = await newSession();
  if (!sessionId) return null;
  const tag = randomUUID().slice(0, 8);
  const names = tracks.map((t) => ({ mid: t.mid, kind: t.kind, trackName: `${t.kind}-${tag}` }));
  const answer = await publish(sessionId, offer, names);
  if (!answer) return null;
  const stored: Tracks = { ...Object.fromEntries(names.map((n) => [n.kind, n.trackName])), mids: Object.fromEntries(names.map((n) => [n.kind, n.mid])) };
  return { sessionId, answer, stored };
}

const goSchema = z.object({ offer: sdpSchema, tracks: tracksSchema, text: z.string().max(280), communeId: z.number().int().nullable().optional() });

/** Step 2: publishes the camera and microphone, then creates the live and its post (followers are told). */
export async function goLive(input: z.infer<typeof goSchema>): Promise<{ ok: true; liveId: string; postId: string; answer: Sdp; hostTopic: string; key: string } | Fail> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const p = goSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const can = await liveAvailability();
  if (!can.ok) return can;
  if (!(await withinLimits(["live-start", viewer.id, 20, 86_400]))) return { ok: false, error: "limit" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" };

  // One live at a time: an earlier one this member left running is closed first.
  const { data: old } = await svc.from("lives").select("id").eq("author_id", viewer.id).eq("status", "live");
  for (const o of (old ?? []) as { id: string }[]) {
    const row = await liveRow(svc, o.id);
    if (row) await finish(svc, row, "author");
  }

  const cam = await publishCamera(p.data.offer, p.data.tracks);
  if (!cam) return { ok: false, error: "failed" };
  const { data: live, error } = await svc.from("lives").insert({ author_id: viewer.id, sfu_session: cam.sessionId, sfu_tracks: cam.stored }).select("id").single();
  if (error || !live) {
    // Also where two phones of the same member start at the same instant: one live per member.
    await closeTracks(cam.sessionId, Object.values(cam.stored.mids ?? {}));
    return { ok: false, error: "failed" };
  }
  const liveId = (live as { id: string }).id;

  // The post is written as the member (the database applies its own rules to it), pointing at the live.
  const supabase = await createClient();
  const row = { author_id: viewer.id, kind: "post", text: p.data.text.trim(), live_id: liveId, commune_id: p.data.communeId ?? null, visibility: "public", lang: viewer.lang };
  let { data: post, error: postErr } = await supabase.from("posts").insert(row).select("id").single();
  if (postErr && /duplicate_post/.test(postErr.message)) {
    // The same title as a few minutes ago (the network dropped and the streamer starts again):
    // fine for a live. The words are still checked before the server writes the post itself.
    const words = await supabase.rpc("check_content", { txt: row.text });
    if (!words.error) ({ data: post, error: postErr } = await svc.from("posts").insert(row).select("id").single());
    else postErr = words.error;
  }
  if (postErr || !post) {
    if (postErr && !/blocked_term|too_many_links/.test(postErr.message)) console.error("live post", postErr.message);
    await svc.from("lives").delete().eq("id", liveId);
    await closeTracks(cam.sessionId, Object.values(cam.stored.mids ?? {}));
    const why = postErr?.message ?? "";
    return { ok: false, error: /blocked_term|too_many_links/.test(why) ? "words" : /rate_limit/.test(why) ? "limit" : "failed" };
  }
  const { data: u } = await svc.from("live_usage").select("lives").eq("month", monthKey()).maybeSingle();
  await svc.from("live_usage").upsert({ month: monthKey(), lives: Number((u as { lives?: number } | null)?.lives ?? 0) + 1 }, { onConflict: "month" });
  revalidatePath("/accueil");
  return { ok: true, liveId, postId: (post as { id: string }).id, answer: cam.answer, hostTopic: hostTopic(liveId), key: ticketFor(cam.sessionId, liveId, viewer.id, "send") };
}

/**
 * The streamer's network changed under them (Wi-Fi to mobile data), or their app closed and
 * they came back within the minute: their phone publishes again on a fresh connection, and
 * every phone in the room is told to fetch the new picture. Same live, same post, same viewers.
 */
export async function republishLive(liveId: string, offer: Sdp, tracks: z.infer<typeof tracksSchema>): Promise<{ ok: true; answer: Sdp; hostTopic: string; key: string } | Fail> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const o = sdpSchema.safeParse(offer);
  const t = tracksSchema.safeParse(tracks);
  if (!UUID.test(liveId) || !o.success || !t.success) return { ok: false, error: "invalid" };
  if (!(await withinLimits(["live-republish", viewer.id, 40, 3600]))) return { ok: false, error: "limit" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" };
  const live = await liveRow(svc, liveId);
  if (!live || live.author_id !== viewer.id) return { ok: false, error: "forbidden" };
  if (live.status !== "live" || quiet(live)) return { ok: false, error: "ended" };
  const cam = await publishCamera(o.data, t.data);
  if (!cam) return { ok: false, error: "failed" };
  await closeTracks(live.sfu_session, Object.values(live.sfu_tracks.mids ?? {}));
  const { data: kept } = await svc.from("lives").update({ sfu_session: cam.sessionId, sfu_tracks: cam.stored, last_beat: new Date().toISOString() }).eq("id", liveId).eq("status", "live").select("id");
  if (!kept?.length) {
    // Ended in the meantime (the owner, the time limit): nothing to publish to.
    await closeTracks(cam.sessionId, Object.values(cam.stored.mids ?? {}));
    return { ok: false, error: "ended" };
  }
  await svc.rpc("live_bump", { p_live: liveId });
  await announce(svc, liveId);
  return { ok: true, answer: cam.answer, hostTopic: hostTopic(liveId), key: ticketFor(cam.sessionId, liveId, viewer.id, "send") };
}

/**
 * The member's own live, if one is still on air (their app closed or the page reloaded less
 * than a minute ago): the "go live" screen offers to carry on with it instead of starting another.
 */
export async function myLiveOnAir(): Promise<{ liveId: string; postId: string; title: string; state: LiveState } | null> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc) return null;
  const { data } = await svc.from("lives").select("id").eq("author_id", viewer.id).eq("status", "live").not("post_id", "is", null).order("started_at", { ascending: false }).limit(1).maybeSingle();
  const live = data ? await liveRow(svc, (data as { id: string }).id) : null;
  if (!live?.post_id || quiet(live)) return null;
  const { data: post } = await svc.from("posts").select("text, deleted_at, is_hidden").eq("id", live.post_id).maybeSingle();
  const p = post as { text: string; deleted_at: string | null; is_hidden: boolean } | null;
  if (!p || p.deleted_at || p.is_hidden) return null;
  return { liveId: live.id, postId: live.post_id, title: p.text, state: await stateOf(svc, live, viewer.id) };
}

/** Ends a live for everyone: the database first, then Cloudflare cuts every picture, then the room is told. */
async function finish(svc: Svc, live: LiveRow, by: "author" | "owner" | "timeout" | "cap") {
  if (live.status === "live") {
    await svc.from("lives").update({ status: "ended", ended_at: new Date().toISOString(), ended_by: by, viewers_now: 0 }).eq("id", live.id).eq("status", "live");
  }
  const guests = await guestRows(svc, live.id, ["live"]);
  await Promise.all([
    closeTracks(live.sfu_session, Object.values(live.sfu_tracks.mids ?? {})),
    ...guests.map((g) => closeTracks(g.sfu_session, Object.values(g.sfu_tracks.mids ?? {}))),
  ]);
  await svc.from("live_guests").update({ status: "left", updated_at: new Date().toISOString() }).eq("live_id", live.id).neq("status", "left");
  await svc.from("live_viewers").delete().eq("live_id", live.id);
  await tellRoom(live.id, "state", { s: "ended", n: 0, v: live.lineup_version + 1, by });
  // iPhones showing the live on the Lock Screen / Dynamic Island: "Terminé", then gone.
  await endLiveCards(live.id);
}

/**
 * The streamer's phone, every 15 seconds: still live. The server counts who is watching, tidies
 * the room (a guest whose phone went quiet, an invitation nobody answered) and answers whether
 * to keep going: "ended" when the live is over (the owner stopped it, it reached its longest),
 * "unsure" when the server could not tell this time, in which case the phone simply asks again.
 *
 * `key` names the connection this phone is sending on (goLive and republishLive hand it out).
 * When the member carried the live on from another phone, the camera on air is no longer this
 * one: the answer is "moved", and this phone stops instead of filming for nobody.
 */
export async function liveBeat(liveId: string, key?: string): Promise<{ status: "live"; viewers: number; version: number } | { status: "ended"; by?: "owner" | "timeout" } | { status: "moved" } | Unsure> {
  if (!UUID.test(liveId)) return { status: "ended" };
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc) return { status: "unsure" };
  const { data: found, error: readErr } = await svc.from("lives").select("id, author_id, post_id, status, started_at, last_beat, viewers_now, lineup_version, sfu_session, sfu_tracks, ended_by").eq("id", liveId).maybeSingle();
  if (readErr) return { status: "unsure" };
  const live = found as (LiveRow & { ended_by: string | null }) | null;
  if (!live || live.author_id !== viewer.id) return { status: "ended" };
  if (live.status !== "live") return { status: "ended", by: live.ended_by === "owner" ? "owner" : live.ended_by === "timeout" ? "timeout" : undefined };
  if (typeof key === "string" && key && key !== ticketFor(live.sfu_session, liveId, viewer.id, "send")) return { status: "moved" };
  if (Date.now() - Date.parse(live.started_at) > LIVE_MAX_SECONDS * 1000) {
    await finish(svc, live, "timeout");
    return { status: "ended", by: "timeout" };
  }
  // Suspended while on air, or lives switched off in the control center: the live stops at the next "still here".
  const settings = await getSettings();
  if (suspended(viewer) || !allowed(settings, "lives", Boolean(viewer.is_admin || viewer.is_owner))) {
    await finish(svc, live, "owner");
    return { status: "ended", by: "owner" };
  }
  const { data, error } = await svc.rpc("live_host_beat", { p_live: liveId });
  if (error) return { status: "unsure" };
  const r = (data ?? {}) as { viewers?: number; version?: number | null; gone?: string[]; expired?: string[] };
  // Ended between the two steps (stopped from the control center): the update found no live row.
  if (r.version == null) return { status: "ended", by: "owner" };
  const viewers = Number(r.viewers ?? 0);
  const version = Number(r.version);
  if (r.gone?.length) {
    // A guest whose phone went quiet: their picture is cut at Cloudflare too.
    const { data: rows } = await svc.from("live_guests").select("user_id, sfu_session, sfu_tracks").eq("live_id", liveId).in("user_id", r.gone);
    await Promise.all(((rows ?? []) as Pick<GuestRow, "user_id" | "sfu_session" | "sfu_tracks">[]).map((g) => closeTracks(g.sfu_session, Object.values(g.sfu_tracks?.mids ?? {}))));
  }
  await tellRoom(liveId, "state", { s: "live", n: viewers, v: version });
  // The watching count on followers' Live Activities, after the answer (every 2 min at most).
  after(() => updateLiveCards(liveId, viewers));
  // Someone whose invitation ran out is told, so the invitation leaves their screen.
  for (const x of (r.expired ?? []).slice(0, 5)) await tellRoom(liveId, "state", { s: "live", n: viewers, v: version, x });
  return { status: "live", viewers, version };
}

/** The streamer ends the live. The post stays, marked as ended. */
export async function endLive(liveId: string): Promise<{ ok: boolean }> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc || !UUID.test(liveId)) return { ok: false };
  const live = await liveRow(svc, liveId);
  if (!live || live.author_id !== viewer.id) return { ok: false };
  await finish(svc, live, "author");
  return { ok: true };
}

/** Owner, admins and moderators: stop any live at once (Cloudflare cuts the picture). */
export async function staffEndLive(liveId: string): Promise<{ ok: boolean }> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc || !staffOf(viewer) || !UUID.test(liveId)) return { ok: false };
  const live = await liveRow(svc, liveId);
  if (!live) return { ok: false };
  await finish(svc, live, "owner");
  await svc.from("admin_log").insert({ actor_id: viewer.id, action: "end_live", target_user_id: live.author_id, details: { live_id: live.id, post_id: live.post_id } });
  revalidatePath("/controle");
  return { ok: true };
}

/**
 * A post was deleted (by its author) or hidden (by staff): if it announced a live still on air,
 * the live ends with it. Checks who is asking by itself, since any phone can call this.
 */
export async function endLiveOfPost(postId: string): Promise<void> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc || !UUID.test(postId)) return;
  const { data } = await svc.from("lives").select("id").eq("post_id", postId).eq("status", "live").maybeSingle();
  const live = data ? await liveRow(svc, (data as { id: string }).id) : null;
  if (!live) return;
  if (live.author_id === viewer.id) await finish(svc, live, "author");
  else if (staffOf(viewer)) await finish(svc, live, "owner");
}

// ---------------------------------------------------------------------------
// Watching
// ---------------------------------------------------------------------------

/** Who is asking: a member, or a visitor known by the random id their browser made for this visit. */
async function watcher(vid?: string) {
  const viewer = await getViewer();
  const anon = typeof vid === "string" && VID.test(vid) ? vid : "none";
  return { viewer, who: viewer?.id ?? `anon:${anon}` };
}

/**
 * The room's state: on air or not, who is on screen, how many are watching, what the asker is.
 * A live that no longer exists (its author's account was removed) is "ended". Throws when the
 * database could not be asked.
 */
export async function liveState(liveId: string): Promise<LiveState | null> {
  if (!UUID.test(liveId)) return null;
  const svc = createServiceClient();
  if (!svc) return null;
  const [viewer, live] = await Promise.all([getViewer(), liveRow(svc, liveId)]);
  if (!live) return { status: "ended", viewers: 0, version: 0, stage: [], me: "viewer", startedAt: new Date(0).toISOString() };
  // Nobody is there to say "still here": the live is over even if nobody has closed it yet.
  if (live.status === "live" && quiet(live)) {
    await svc.rpc("lives_sweep");
    after(() => endLiveCards(live.id));
    return stateOf(svc, { ...live, status: "ended" }, viewer?.id ?? null);
  }
  return stateOf(svc, live, viewer?.id ?? null);
}

const haveSchema = z.array(z.object({ mid: z.string().max(10), name: z.string().max(60), rid: z.enum(["a", "b"]).optional() })).max(40);

/**
 * A phone asks for the pictures and sounds of everyone on screen that it does not have yet
 * (all of them the first time). Cloudflare answers with an offer the phone must answer
 * (answerLive). Also switches the versions it already receives between full and half when
 * someone joins or leaves the screen.
 */
export async function syncLive(
  liveId: string,
  session: { id: string; ticket: string } | null,
  have: z.infer<typeof haveSchema>,
  vid?: string,
  /** True when this same phone is on screen (it must not receive itself back). */
  onScreen = false,
): Promise<{ ok: true; sessionId: string; ticket: string; ice: RTCIceServer[] | null; offer: Sdp | null; tracks: Incoming[]; prefer: { mid: string; rid: "a" | "b" }[]; /** Tracks Cloudflare could not hand over this time (their phone was just connecting): ask again shortly. */ owed: number; state: LiveState } | Fail> {
  if (!UUID.test(liveId) || !haveSchema.safeParse(have).success) return { ok: false, error: "invalid" };
  if (!livesConfigured()) return { ok: false, error: "unavailable" };
  const { viewer, who } = await watcher(vid);
  if (session && !ticketOk(session.ticket, session.id, liveId, who, "recv")) return { ok: false, error: "invalid" };
  // Members: by account. Visitors: by network, generously (a whole mobile network can share one address).
  const limit: Parameters<typeof withinLimits>[0] = viewer ? ["live-sync", viewer.id, 120, 600] : ["live-sync-anon", (await clientNetwork()) || "local", 600, 600];
  if (!(await withinLimits(limit))) return { ok: false, error: "limit" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" };
  const live = await liveRow(svc, liveId);
  if (!live) return { ok: false, error: "ended" };
  if (live.status !== "live" || quiet(live)) return { ok: false, error: "ended" };
  if (viewer && (await blockedBetween(svc, live.author_id, viewer.id))) return { ok: false, error: "blocked" };

  const guests = await guestRows(svc, liveId, ["live"]);
  const settings = await getSettings();
  const cap = settings.live_limits.monthly_gb;
  // Full quality when one person is on screen and the month's cap is not reached; the half version otherwise.
  const solo = guests.length === 0;
  const rid: "a" | "b" = solo && !(cap > 0 && (await usedGb(svc)) >= cap) ? "a" : "b";

  const sources = [{ uid: live.author_id, session: live.sfu_session, tracks: live.sfu_tracks }, ...guests.filter((g) => g.sfu_session).map((g) => ({ uid: g.user_id, session: g.sfu_session!, tracks: g.sfu_tracks }))].filter((s) => !(onScreen === true && s.uid === viewer?.id));
  const wanted: (Pull & { uid: string; kind: "video" | "audio" })[] = sources.flatMap((s) => [
    ...(s.tracks.video ? [{ uid: s.uid, kind: "video" as const, sessionId: s.session, trackName: s.tracks.video, rid }] : []),
    ...(s.tracks.audio ? [{ uid: s.uid, kind: "audio" as const, sessionId: s.session, trackName: s.tracks.audio }] : []),
  ]);
  const has = new Map(have.map((h) => [h.name, h]));
  const missing = wanted.filter((w) => !has.has(w.trackName));
  const change = wanted.filter((w) => w.kind === "video" && has.has(w.trackName) && has.get(w.trackName)!.rid !== rid).map((w) => ({ ...w, mid: has.get(w.trackName)!.mid }));

  const sessionId = session?.id ?? (missing.length ? await newSession() : null);
  const state = await stateOf(svc, live, viewer?.id ?? null);
  if (!sessionId) {
    // Nothing to receive (the streamer alone on screen asks for nobody): no session needed yet.
    return missing.length ? { ok: false, error: "failed" } : { ok: true, sessionId: "", ticket: "", ice: null, offer: null, tracks: [], prefer: [], owed: 0, state };
  }
  let offer: Sdp | null = null;
  let tracks: Incoming[] = [];
  if (missing.length) {
    const sub = await subscribe(sessionId, missing);
    if (!sub) return { ok: false, error: "failed" };
    offer = sub.offer;
    tracks = sub.tracks.map((t) => {
      const w = missing.find((m) => m.trackName === t.trackName)!;
      return { mid: t.mid, name: t.trackName, uid: w.uid, kind: w.kind, ...(w.kind === "video" ? { rid } : {}) };
    });
  }
  const switched = change.length && (await prefer(sessionId, change)) ? change.map((c) => ({ mid: c.mid, rid })) : [];
  return { ok: true, sessionId, ticket: ticketFor(sessionId, liveId, who, "recv"), ice: session ? null : await liveIce(), offer, tracks, prefer: switched, owed: missing.length - tracks.length, state };
}

/** The phone's answer to Cloudflare's offer. */
export async function answerLive(liveId: string, sessionId: string, ticket: string, answer: Sdp, vid?: string): Promise<{ ok: boolean }> {
  const { who } = await watcher(vid);
  const a = sdpSchema.safeParse(answer);
  if (!UUID.test(liveId) || !a.success || !ticketOk(ticket, sessionId, liveId, who, "recv")) return { ok: false };
  return { ok: await renegotiate(sessionId, a.data) };
}

/**
 * A phone, every 30 seconds while the picture plays: still watching. Feeds the viewer count and
 * the month's usage. Only a phone that really received a session from us is counted.
 */
export async function watchBeat(liveId: string, sessionId: string, ticket: string, vid?: string): Promise<void> {
  const { viewer, who } = await watcher(vid);
  if (!UUID.test(liveId) || !ticketOk(ticket, sessionId, liveId, who, "recv")) return;
  const svc = createServiceClient();
  await svc?.rpc("live_watch", { p_live: liveId, p_viewer: viewerKey(who), p_user: viewer?.id ?? null, p_solo_kbps: KBPS.full + KBPS.audio, p_each_kbps: KBPS.half + KBPS.audio });
}

/**
 * A guest's phone, every 15 seconds while its camera is on screen: still here. Answers false when
 * the server no longer has them on screen (taken off, or the live ended): the phone stops its camera.
 */
export async function stageBeat(liveId: string): Promise<{ on: boolean }> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!UUID.test(liveId)) return { on: false };
  if (!viewer || !svc) throw new Error("stage beat: no session");
  const { data, error } = await svc.from("live_guests").update({ seen_at: new Date().toISOString() }).eq("live_id", liveId).eq("user_id", viewer.id).eq("status", "live").select("user_id");
  if (error) throw new Error(`stage beat: ${error.message}`);
  return { on: Boolean(data?.length) };
}

/** What a phone missed while the room's channel was away: the state and the comments after `after`, in one trip. */
export async function catchUp(liveId: string, after = 0): Promise<{ state: LiveState | null; comments: LiveComment[] }> {
  const [state, comments] = await Promise.all([liveState(liveId), liveComments(liveId, after)]);
  return { state, comments };
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

/** The latest comments of a room (newest last), for someone who just came in or lost the connection. */
export async function liveComments(liveId: string, after = 0): Promise<LiveComment[]> {
  if (!UUID.test(liveId)) return [];
  const supabase = await createClient();
  const { data } = await supabase.from("live_messages").select("id, text, created_at, user_id").eq("live_id", liveId).gt("id", Math.max(0, Math.floor(Number(after) || 0))).order("id", { ascending: false }).limit(40);
  const rows = (data ?? []) as { id: number; text: string; created_at: string; user_id: string }[];
  if (!rows.length) return [];
  const { data: who } = await supabase.from("profiles").select(PERSON).in("id", Array.from(new Set(rows.map((r) => r.user_id))));
  const by = new Map(((who ?? []) as LivePerson[]).map((x) => [x.id, x]));
  return rows.reverse().filter((r) => by.has(r.user_id)).map((r) => ({ id: r.id, text: r.text, at: r.created_at, user: by.get(r.user_id)! }));
}

/** A member writes in the room. Checked here, stored, then sent (signed) to everyone in the room. */
export async function sendLiveComment(liveId: string, text: string): Promise<{ ok: true; comment: LiveComment } | Fail> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const body = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!UUID.test(liveId) || !body) return { ok: false, error: "invalid" };
  if (suspended(viewer)) return { ok: false, error: "suspended" };
  const settings = await getSettings();
  if (!allowed(settings, "interactions", Boolean(viewer.is_admin || viewer.is_owner))) return { ok: false, error: "unavailable" };
  if (!(await withinLimits(["live-comment", viewer.id, 15, 60]))) return { ok: false, error: "limit" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" };
  const live = await liveRow(svc, liveId);
  if (!live || live.status !== "live") return { ok: false, error: "ended" };
  if (await blockedBetween(svc, live.author_id, viewer.id)) return { ok: false, error: "blocked" };
  // The same word list as posts and replies.
  if ((await svc.rpc("check_content", { txt: body })).error) return { ok: false, error: "words" };
  const { data, error } = await svc.from("live_messages").insert({ live_id: liveId, user_id: viewer.id, text: body }).select("id, created_at").single();
  if (error || !data) return { ok: false, error: "failed" };
  const row = data as { id: number; created_at: string };
  const comment: LiveComment = { id: row.id, text: body, at: row.created_at, user: { id: viewer.id, handle: viewer.handle, display_name: viewer.display_name, avatar_url: viewer.avatar_url, verified: viewer.verified, account_type: viewer.account_type, is_owner: viewer.is_owner } };
  await tellRoom(liveId, "comment", comment as unknown as Record<string, unknown>);
  return { ok: true, comment };
}

/** The streamer or staff remove a comment from the room. */
export async function removeLiveComment(liveId: string, id: number): Promise<{ ok: boolean }> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc || !UUID.test(liveId) || !Number.isInteger(id)) return { ok: false };
  const live = await liveRow(svc, liveId);
  if (!live || (live.author_id !== viewer.id && !staffOf(viewer))) return { ok: false };
  await svc.from("live_messages").update({ deleted_at: new Date().toISOString() }).eq("id", id).eq("live_id", liveId);
  await tellRoom(liveId, "uncomment", { id });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Guests on screen
// ---------------------------------------------------------------------------

async function setGuest(svc: Svc, liveId: string, userId: string, patch: Record<string, unknown>) {
  return svc.from("live_guests").upsert({ live_id: liveId, user_id: userId, updated_at: new Date().toISOString(), ...patch }, { onConflict: "live_id,user_id" });
}

/** A viewer asks to come on screen. Only the streamer is told. */
export async function requestStage(liveId: string): Promise<{ ok: true } | Fail> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  if (!UUID.test(liveId)) return { ok: false, error: "invalid" };
  if (suspended(viewer)) return { ok: false, error: "suspended" };
  if (isTeen(await getViewerPrivate())) return { ok: false, error: "adults_only" };
  if (!(await withinLimits(["live-request", viewer.id, 8, 600]))) return { ok: false, error: "limit" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" };
  const live = await liveRow(svc, liveId);
  if (!live || live.status !== "live") return { ok: false, error: "ended" };
  if (live.author_id === viewer.id) return { ok: false, error: "invalid" };
  if (await blockedBetween(svc, live.author_id, viewer.id)) return { ok: false, error: "blocked" };
  const mine = (await guestRows(svc, liveId, ["live", "invited", "requested"])).find((g) => g.user_id === viewer.id);
  if (!mine) await setGuest(svc, liveId, viewer.id, { status: "requested" });
  await broadcast(hostTopic(liveId), "request", {});
  return { ok: true };
}

/** The streamer's list: who asked to come on screen, and who was invited and has not answered yet. */
/**
 * The lives on air, as post ids in the Live tab's order (people you follow first, then the most
 * watched). The room swipes up and down through them.
 */
export async function liveQueue(): Promise<string[]> {
  const viewer = await getViewer().catch(() => null);
  const { fetchLivesNow } = await import("@/lib/data/lives");
  const list = await fetchLivesNow(await createClient(), viewer?.id ?? null, 100);
  return list.map((p) => p.id);
}

export async function stageRequests(liveId: string): Promise<{ person: LivePerson; status: "requested" | "invited" }[]> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc || !UUID.test(liveId)) return [];
  const live = await liveRow(svc, liveId);
  if (!live || live.author_id !== viewer.id || live.status !== "live") return [];
  const rows = await guestRows(svc, liveId, ["requested", "invited"]);
  const who = await people(svc, rows.map((r) => r.user_id));
  return rows.filter((r) => who.has(r.user_id)).map((r) => ({ person: who.get(r.user_id)!, status: r.status as "requested" | "invited" }));
}

/** The streamer says yes to a request, or invites someone who is in the room. */
export async function inviteToStage(liveId: string, userId: string): Promise<{ ok: true } | Fail> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  if (!svc || !UUID.test(liveId) || !UUID.test(userId) || userId === viewer.id) return { ok: false, error: "invalid" };
  const live = await liveRow(svc, liveId);
  if (!live || live.status !== "live") return { ok: false, error: "ended" };
  if (live.author_id !== viewer.id) return { ok: false, error: "forbidden" };
  if (await blockedBetween(svc, viewer.id, userId)) return { ok: false, error: "blocked" };
  const rows = await guestRows(svc, liveId, ["live", "invited"]);
  if (rows.some((g) => g.user_id === userId && g.status === "live")) return { ok: true };
  if (rows.filter((g) => g.user_id !== userId).length >= LIVE_MAX_GUESTS) return { ok: false, error: "full" };
  // Refused for an account that cannot come on screen: the host is not told why.
  if ((await setGuest(svc, liveId, userId, { status: "invited" })).error) return { ok: false, error: "not_available" };
  await announce(svc, liveId, { i: userId });
  return { ok: true };
}

/** A guest's phone publishes its camera and microphone: they are on screen. */
export async function joinStage(liveId: string, offer: Sdp, tracks: z.infer<typeof tracksSchema>): Promise<{ ok: true; answer: Sdp } | Fail> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const o = sdpSchema.safeParse(offer);
  const t = tracksSchema.safeParse(tracks);
  if (!UUID.test(liveId) || !o.success || !t.success) return { ok: false, error: "invalid" };
  if (suspended(viewer)) return { ok: false, error: "suspended" };
  if (!livesConfigured()) return { ok: false, error: "unavailable" };
  if (!(await withinLimits(["live-join", viewer.id, 40, 3600]))) return { ok: false, error: "limit" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "unavailable" };
  const live = await liveRow(svc, liveId);
  if (!live || live.status !== "live" || quiet(live)) return { ok: false, error: "ended" };
  const rows = await guestRows(svc, liveId, ["live", "invited"]);
  const mine = rows.find((g) => g.user_id === viewer.id);
  // Only someone the streamer invited comes on screen.
  if (!mine) return { ok: false, error: "forbidden" };
  if (rows.filter((g) => g.status === "live" && g.user_id !== viewer.id).length >= LIVE_MAX_GUESTS) return { ok: false, error: "full" };
  if (mine.status === "live") await closeTracks(mine.sfu_session, Object.values(mine.sfu_tracks.mids ?? {}));
  const cam = await publishCamera(o.data, t.data);
  if (!cam) return { ok: false, error: "failed" };
  const now = new Date().toISOString();
  const { error: saveErr } = await setGuest(svc, liveId, viewer.id, { status: "live", joined_at: mine.status === "live" ? mine.joined_at ?? now : now, seen_at: now, sfu_session: cam.sessionId, sfu_tracks: cam.stored });
  if (saveErr) {
    await closeTracks(cam.sessionId, Object.values(cam.stored.mids ?? {}));
    return { ok: false, error: "failed" };
  }
  await svc.rpc("live_bump", { p_live: liveId });
  await announce(svc, liveId);
  return { ok: true, answer: cam.answer };
}

/**
 * Someone leaves the screen or gives up a request or an invitation: a guest by themselves
 * (no userId), or the streamer or staff taking `userId` off.
 */
export async function leaveStage(liveId: string, userId?: string): Promise<{ ok: boolean }> {
  const viewer = await getViewer();
  const svc = createServiceClient();
  if (!viewer || !svc || !UUID.test(liveId) || (userId !== undefined && !UUID.test(userId))) return { ok: false };
  const target = userId ?? viewer.id;
  const live = await liveRow(svc, liveId);
  if (!live) return { ok: false };
  if (target !== viewer.id && live.author_id !== viewer.id && !staffOf(viewer)) return { ok: false };
  const row = (await guestRows(svc, liveId, ["live", "invited", "requested"])).find((g) => g.user_id === target);
  if (!row) return { ok: true };
  await setGuest(svc, liveId, target, { status: "left" });
  if (row.status === "live") {
    await closeTracks(row.sfu_session, Object.values(row.sfu_tracks.mids ?? {}));
    await svc.rpc("live_bump", { p_live: liveId });
  }
  // The person concerned is told too (their phone stops its camera, or drops the invitation).
  await announce(svc, liveId, { x: target });
  return { ok: true };
}
