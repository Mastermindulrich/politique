import { createECDH, createHmac, createPrivateKey, createSign, timingSafeEqual, type KeyObject } from "node:crypto";
import { broadcast, iceServers } from "@/lib/calls";

/**
 * Live video ("En direct"): server side.
 *
 * Each phone on screen (the streamer and up to LIVE_MAX_GUESTS guests) sends its camera once to
 * Cloudflare Realtime, an SFU (selective forwarding unit), which copies it to every viewer. Our
 * server never carries video: it only holds the Cloudflare key and asks Cloudflare to open a
 * session, publish someone's tracks, or hand a viewer a copy of them.
 *
 * The streamer sends three versions of the picture at once (simulcast): full quality (rid "a",
 * up to 1080p), half (rid "b") and a quarter (rid "c"). Cloudflare gives each viewer the best
 * one their connection carries and switches by itself when the network changes. With guests on
 * screen everyone is shown smaller, so viewers get the half version of each.
 *
 * Every phone has one Cloudflare session to receive, and the phones on screen a second one to
 * send, as Cloudflare advises: the two never have to negotiate at the same time.
 *
 * Pricing (checked 2026-12-06): Cloudflare Realtime bills what it sends out to viewers, $0.05
 * per GB after 1,000 free GB a month, shared with the calls' TURN relay. What the phones on
 * screen upload is free.
 *
 * Environment (Vercel, server only):
 *   CLOUDFLARE_REALTIME_APP_ID     App ID from dash.cloudflare.com > Realtime > SFU
 *   CLOUDFLARE_REALTIME_APP_TOKEN  its App Secret
 * Without them lives are switched off and every "En direct" button is hidden.
 */

const APP_ID = process.env.CLOUDFLARE_REALTIME_APP_ID || "";
const APP_TOKEN = process.env.CLOUDFLARE_REALTIME_APP_TOKEN || "";
const SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
// CLOUDFLARE_REALTIME_API is only for tests on a developer's machine (a stand-in for Cloudflare).
const API = process.env.CLOUDFLARE_REALTIME_API || "https://rtc.live.cloudflare.com/v1/apps";

/** Longest live. Past it the server ends it at the streamer's next "still here". */
export const LIVE_MAX_SECONDS = 4 * 60 * 60;
/** A live whose streamer's phone has said nothing for this long is over (network lost, app closed). Same value in lives_sweep(). */
export const LIVE_SILENCE_MS = 60_000;
/** Guests on screen with the streamer at once (four faces in all). */
export const LIVE_MAX_GUESTS = 3;
/** What a viewer is sent, in kbit/s: one person in full quality, or each person in the half version. */
export const KBPS = { full: 3100, half: 1050, audio: 40 } as const;

export function livesConfigured() {
  return Boolean(APP_ID && APP_TOKEN && SECRET);
}

export type Sdp = { type: "offer" | "answer"; sdp: string };
type TrackOut = { mid?: string; trackName?: string; sessionId?: string; errorCode?: string; errorDescription?: string };
type SfuAnswer = { sessionDescription?: Sdp; tracks?: TrackOut[]; requiresImmediateRenegotiation?: boolean; errorCode?: string; errorDescription?: string };

async function sfu<T = SfuAnswer>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T | null> {
  if (!livesConfigured()) return null;
  try {
    const res = await fetch(`${API}/${encodeURIComponent(APP_ID)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${APP_TOKEN}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      // Cloudflare answers in well under a second. A request that hangs must not hold a phone's
      // whole queue behind it: give up and let the phone ask again.
      signal: AbortSignal.timeout(8000),
    });
    const data = (await res.json().catch(() => null)) as (T & { errorCode?: string; errorDescription?: string }) | null;
    if (!res.ok || !data || data.errorCode) {
      console.error("live sfu", method, path.replace(/[0-9a-f]{20,}/gi, "…"), res.status, data?.errorCode, data?.errorDescription?.slice(0, 200));
      return null;
    }
    return data;
  } catch (e) {
    console.error("live sfu", method, (e as Error).message);
    return null;
  }
}

/** A new, empty Cloudflare session (one per connection of a phone). */
export async function newSession(): Promise<string | null> {
  const r = await sfu<{ sessionId?: string }>("POST", "/sessions/new");
  return r?.sessionId ?? null;
}

/**
 * Publishes a camera and a microphone. `offer` is the phone's SDP offer; `tracks` maps each
 * transceiver's mid to the name it is published under. Returns Cloudflare's answer.
 */
export async function publish(sessionId: string, offer: Sdp, tracks: { mid: string; trackName: string }[]) {
  const r = await sfu("POST", `/sessions/${encodeURIComponent(sessionId)}/tracks/new`, {
    sessionDescription: offer,
    tracks: tracks.map((t) => ({ location: "local", mid: t.mid, trackName: t.trackName })),
  });
  if (!r?.sessionDescription || r.tracks?.some((t) => t.errorCode)) return null;
  return r.sessionDescription;
}

/** One published track a viewer should receive. `rid` (video only) is the version to prefer. */
export type Pull = { sessionId: string; trackName: string; rid?: "a" | "b" };

const remote = (p: Pull) => ({
  location: "remote",
  sessionId: p.sessionId,
  trackName: p.trackName,
  // Start at the preferred version; Cloudflare steps down a, b, c by itself when the viewer's
  // network cannot keep up, and when a version is missing (a guest sends only b and c).
  ...(p.rid ? { simulcast: { preferredRid: p.rid, priorityOrdering: "asciibetical", ridNotAvailable: "asciibetical" } } : {}),
});

/**
 * Gives a receiving session a copy of published tracks. Cloudflare answers with an offer the
 * phone must answer (see `renegotiate`), and the mid each track arrives on.
 */
export async function subscribe(receiver: string, pulls: Pull[]) {
  if (!pulls.length) return null;
  const r = await sfu("POST", `/sessions/${encodeURIComponent(receiver)}/tracks/new`, { tracks: pulls.map(remote) });
  if (!r?.sessionDescription) return null;
  const out = (r.tracks ?? []).map((t, i) => ({ mid: t.errorCode ? "" : t.mid ?? "", trackName: pulls[i]?.trackName ?? t.trackName ?? "" }));
  // A track that could not be added (its phone just left) is skipped; the rest still play.
  return { offer: r.sessionDescription, tracks: out.filter((t) => t.mid) };
}

/** The phone's answer to the offer `subscribe` returned. */
export async function renegotiate(sessionId: string, answer: Sdp) {
  const r = await sfu<{ errorCode?: string }>("PUT", `/sessions/${encodeURIComponent(sessionId)}/renegotiate`, { sessionDescription: answer });
  return Boolean(r);
}

/** Changes which version of a video a receiving session prefers (full when alone on screen, half otherwise). */
export async function prefer(receiver: string, changes: (Pull & { mid: string })[]) {
  if (!changes.length) return true;
  const r = await sfu("PUT", `/sessions/${encodeURIComponent(receiver)}/tracks/update`, { tracks: changes.map((c) => ({ ...remote(c), mid: c.mid })) });
  return Boolean(r);
}

/** Stops a session's tracks at Cloudflare, with no negotiation: viewers lose that picture at once. */
export async function closeTracks(sessionId: string | null | undefined, mids: string[]) {
  if (!sessionId || !mids.length) return false;
  const r = await sfu("PUT", `/sessions/${encodeURIComponent(sessionId)}/tracks/close`, { tracks: mids.map((mid) => ({ mid })), force: true });
  return Boolean(r);
}

/**
 * ICE servers for a live: Cloudflare's STUN, plus the calls' TURN relay for networks that block
 * the direct way (offices, some mobile networks). Phones only ever talk to Cloudflare here, never
 * to each other, so nobody's address is shown to another member.
 */
export async function liveIce(): Promise<RTCIceServer[]> {
  const turn = (await iceServers().catch(() => null)) ?? [];
  return [{ urls: "stun:stun.cloudflare.com:3478" }, ...turn];
}

const mac = (purpose: string, value: string) => createHmac("sha256", `politique-live-${purpose}:${SECRET}`).update(value).digest("base64url");

/**
 * A ticket proves a Cloudflare session id came from our server for this member (or visitor),
 * this live and this use, so nobody can negotiate or publish on a session that is not theirs.
 */
export function ticketFor(sessionId: string, liveId: string, who: string, use: "recv" | "send") {
  return mac("ticket", `${sessionId}|${liveId}|${who}|${use}`).slice(0, 43);
}
export function ticketOk(ticket: string, sessionId: string, liveId: string, who: string, use: "recv" | "send") {
  const want = Buffer.from(ticketFor(sessionId, liveId, who, use));
  const got = Buffer.from(String(ticket || ""));
  return got.length === want.length && timingSafeEqual(got, want);
}

/** A viewer as the viewer count knows them: a keyed hash, so no member id or address is stored in the clear. */
export const viewerKey = (who: string) => mac("viewer", who).slice(0, 32);

/** The Realtime broadcast topic of one live room: comments, reactions, "something changed". */
export const roomTopic = (liveId: string) => `live-${liveId}`;
/** The streamer's own topic (requests to come on screen). Only the streamer's phone is told its name. */
export const hostTopic = (liveId: string) => `live-host-${mac("host", liveId).slice(0, 32)}`;

// ---------------------------------------------------------------------------
// Signed room events
// ---------------------------------------------------------------------------
// Anyone can send on a public Realtime topic, so a comment that arrives there proves nothing
// about who wrote it. The server therefore signs what it sends to a room (ECDSA P-256), and
// every phone checks the signature with the public key before showing a comment or believing
// "the live has ended". The key pair is derived from the service key: nothing new to configure.

let pair: { priv: KeyObject; jwk: { kty: "EC"; crv: "P-256"; x: string; y: string } } | null = null;
function keys() {
  if (pair || !SECRET) return pair;
  const ecdh = createECDH("prime256v1");
  // 32 bytes from an HMAC are a valid P-256 private key except with negligible probability.
  const d = createHmac("sha256", `politique-live-sign:${SECRET}`).update("p256").digest();
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey();
  const jwk = { kty: "EC" as const, crv: "P-256" as const, x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33, 65).toString("base64url") };
  pair = { priv: createPrivateKey({ key: { ...jwk, d: d.toString("base64url") }, format: "jwk" }), jwk };
  return pair;
}

/** The public key phones verify room events with. Safe to send to anyone. */
export function roomPublicKey() {
  return keys()?.jwk ?? null;
}

/** Sends a signed event to a live's room. `data` must be plain JSON. */
export async function tellRoom(liveId: string, event: "comment" | "uncomment" | "state", data: Record<string, unknown>) {
  const k = keys();
  if (!k) return false;
  const body = JSON.stringify({ l: liveId, e: event, t: Date.now(), d: data });
  const sig = createSign("SHA256").update(body).sign({ key: k.priv, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return broadcast(roomTopic(liveId), "s", { b: body, s: sig });
}
