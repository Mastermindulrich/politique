import { createSign, sign as cryptoSign, createPrivateKey } from "node:crypto";
import http2 from "node:http2";

/**
 * Native push for the Android and iOS apps (folder `mobile/`), with no extra dependency.
 *
 * Android goes through Firebase Cloud Messaging (HTTP v1):
 *   FCM_SERVICE_ACCOUNT  the Firebase service-account JSON (raw or base64)
 * iPhone goes straight to Apple (APNs, token auth):
 *   APNS_KEY             the .p8 key text (raw, base64, or with \n escapes)
 *   APNS_KEY_ID, APNS_TEAM_ID
 *   APNS_BUNDLE_ID       default com.politiqueci.app
 *   APNS_ENV             "production" or "sandbox"; unset tries production, then sandbox
 *
 * Devices are stored in push_subscriptions with endpoint https://native.invalid/<android|ios>/<token>.
 * iPhones also store a VoIP token (https://native.invalid/ios-voip/<token>) used only for incoming
 * calls: it wakes the app and CallKit rings like a phone call (mobile/ios/App/App/CallManager.swift).
 * Android rings from a data-only FCM message (mobile/android/.../CallNotifier.java).
 *
 * Android builds from version 2 on (registered with auth "native2", see lib/native.ts) draw their
 * notifications themselves from data-only messages (mobile/android/.../Notifier.java): conversations
 * with the sender's photo, reply and "mark as read", post photos. Older builds keep Android's own
 * "notification" part.
 *   FCM_RICH             "off" sends every Android phone the older kind again (a switch to fall back on)
 */

export const NATIVE_PREFIX = "https://native.invalid/";

export type NativeMessage = {
  title: string;
  body: string;
  url: string;
  tag: string;
  type: string;
  urgent: boolean;
  ttlSeconds: number;
  badge?: number;
  /** Who it is from (photo for the iPhone's Communication Notifications, mobile/ios PolitiqueNotificationService). */
  sender?: { id: string; name: string; avatar: string | null };
  /** A photo to show in the notification (the post's first photo). */
  image?: string | null;
  /** A message in a group conversation (the title is the group, `sender` who wrote). */
  group?: boolean;
  /** Android only: this build draws notifications itself (see the header). */
  rich?: boolean;
  /** Incoming call (ringing) or its end (caller gave up, nobody answered). */
  call?: { id: string; caller: string; video: boolean; ringing: boolean; cancelOnly?: boolean; avatar?: string | null };
};

export type NativePlatform = "android" | "ios" | "ios-voip";

/** "ok" delivered, "gone" the token is dead (remove it), "error" anything else. */
export type NativeResult = "ok" | "gone" | "error";

export function parseNative(endpoint: string): { platform: NativePlatform; token: string } | null {
  if (!endpoint.startsWith(NATIVE_PREFIX)) return null;
  const [platform, ...rest] = endpoint.slice(NATIVE_PREFIX.length).split("/");
  const token = rest.join("/");
  if ((platform === "android" || platform === "ios" || platform === "ios-voip") && token) return { platform, token };
  return null;
}

export function secretText(v: string | undefined) {
  if (!v) return "";
  const t = v.trim();
  // Raw JSON keeps its own "\n" escapes (JSON.parse reads them); a pasted PEM key may have literal "\n".
  if (t.startsWith("{")) return t;
  if (t.startsWith("-----")) return t.replace(/\\n/g, "\n");
  try {
    return Buffer.from(t, "base64").toString("utf8").trim();
  } catch {
    return "";
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

// ---------------------------------------------------------------------------
// Android: FCM HTTP v1
// ---------------------------------------------------------------------------
type ServiceAccount = { project_id: string; client_email: string; private_key: string };
let account: ServiceAccount | null | undefined;
let fcmToken: { value: string; exp: number } | null = null;

function fcmAccount() {
  if (account !== undefined) return account;
  try {
    const a = JSON.parse(secretText(process.env.FCM_SERVICE_ACCOUNT)) as ServiceAccount;
    account = a.project_id && a.client_email && a.private_key ? a : null;
  } catch {
    account = null;
  }
  return account;
}

export const fcmConfigured = () => Boolean(fcmAccount());

async function fcmAccessToken(a: ServiceAccount) {
  const now = Math.floor(Date.now() / 1000);
  if (fcmToken && fcmToken.exp - 120 > now) return fcmToken.value;
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({ iss: a.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${head}.${claims}`);
  const jwt = `${head}.${claims}.${b64url(signer.sign(a.private_key))}`;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`fcm oauth ${r.status}`);
  const j = (await r.json()) as { access_token: string; expires_in: number };
  fcmToken = { value: j.access_token, exp: now + (j.expires_in || 3600) };
  return j.access_token;
}

/** Data-only messages for calls: the app's own Firebase service rings (or stops) natively. */
export function fcmCallMessage(token: string, m: NativeMessage) {
  const c = m.call!;
  if (!c.ringing) return { token, data: { type: "call_cancel", call_id: c.id }, android: { priority: "high", ttl: "60s" } };
  return {
    token,
    // `avatar`: the caller's photo on the Android call screen (CallNotifier.java); older builds ignore it.
    data: { type: "call", call_id: c.id, url: m.url, caller: c.caller, title: m.title, body: m.body, video: c.video ? "1" : "0", ...(c.avatar ? { avatar: c.avatar } : {}) },
    android: { priority: "high", ttl: `${m.ttlSeconds}s` },
  };
}

async function fcmPost(message: unknown): Promise<NativeResult> {
  const a = fcmAccount();
  if (!a) return "error";
  try {
    const access = await fcmAccessToken(a);
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
      // One slow answer must not hold every other phone's notification.
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) return "ok";
    const text = await r.text();
    if (r.status === 404 || /UNREGISTERED|registration-token-not-registered/i.test(text)) return "gone";
    if (r.status === 400 && /INVALID_ARGUMENT/.test(text) && /token/i.test(text)) return "gone";
    console.error("fcm failed", r.status, text.slice(0, 300));
    return "error";
  } catch (e) {
    console.error("fcm failed", (e as Error).message);
    return "error";
  }
}

export async function sendFcm(token: string, m: NativeMessage): Promise<NativeResult> {
  if (m.call?.ringing) return fcmPost(fcmCallMessage(token, m));
  // A missed call: stop the native ringing first, then leave the usual "missed call" notification.
  if (m.call) {
    const r = await fcmPost(fcmCallMessage(token, m));
    if (r === "gone" || m.call.cancelOnly) return r;
  }
  return fcmPost(m.rich && process.env.FCM_RICH !== "off" ? fcmDataMessage(token, m) : fcmNotificationMessage(token, m));
}

const fcmDelivery = (m: NativeMessage) => ({
  priority: m.urgent ? "high" : "normal",
  ttl: `${m.ttlSeconds}s`,
  collapse_key: m.tag.slice(0, 64),
});

/** Shown by Android itself: builds that do not draw their own notifications. */
export function fcmNotificationMessage(token: string, m: NativeMessage) {
  return {
    token,
    notification: { title: m.title, body: m.body },
    data: { url: m.url, type: m.type, tag: m.tag },
    android: {
      ...fcmDelivery(m),
      notification: {
        tag: m.tag,
        channel_id: m.type === "message" ? "messages" : "general",
        icon: "ic_stat_politique",
        color: "#F07C00",
        default_sound: true,
        notification_count: m.badge,
        ...(m.image ? { image: m.image } : {}),
      },
    },
  };
}

/**
 * Drawn by the app (Notifier.java reads exactly these keys). FCM data values are strings, and a key
 * with nothing to say is left out.
 */
export function fcmDataMessage(token: string, m: NativeMessage) {
  const data: Record<string, string> = { type: m.type, url: m.url, tag: m.tag, title: m.title, body: m.body };
  if (typeof m.badge === "number") data.badge = String(m.badge);
  if (m.sender) {
    data.sender_id = m.sender.id;
    data.sender_name = m.sender.name;
    if (m.sender.avatar) data.sender_avatar = m.sender.avatar;
  }
  if (m.image) data.image = m.image;
  if (m.group) data.group = "1";
  // Conversation bubbles (BubbleActivity.java) can be switched off for everyone from the server.
  if (m.type === "message" && process.env.FCM_BUBBLES === "off") data.bubble = "0";
  return { token, data, android: fcmDelivery(m) };
}

// ---------------------------------------------------------------------------
// iPhone: APNs over HTTP/2 with a token (.p8) key
// ---------------------------------------------------------------------------
let apnsJwt: { value: string; iat: number } | null = null;

export const apnsConfigured = () => Boolean(process.env.APNS_KEY && process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID);

/**
 * Apple refuses a provider token refreshed more often than every 20 minutes (429
 * TooManyProviderTokenUpdates) and one older than an hour. Pushes leave from many short-lived
 * server instances, so every instance signs the same `iat`, rounded to the half hour: they all
 * present the identical token, and it changes exactly once every 30 minutes.
 */
function apnsToken() {
  const iat = Math.floor(Date.now() / 1000 / 1800) * 1800;
  if (apnsJwt?.iat === iat) return apnsJwt.value;
  const key = createPrivateKey(secretText(process.env.APNS_KEY));
  const head = b64url(JSON.stringify({ alg: "ES256", kid: process.env.APNS_KEY_ID }));
  const claims = b64url(JSON.stringify({ iss: process.env.APNS_TEAM_ID, iat }));
  const sig = cryptoSign("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  apnsJwt = { value: `${head}.${claims}.${b64url(sig)}`, iat };
  return apnsJwt.value;
}

function apnsRequest(host: string, token: string, headers: Record<string, string>, body: string) {
  return new Promise<{ status: number; reason: string }>((resolve) => {
    const client = http2.connect(`https://${host}`);
    let settled = false;
    const done = (status: number, reason: string) => {
      if (settled) return;
      settled = true;
      client.close();
      resolve({ status, reason });
    };
    client.on("error", (e) => done(0, e.message));
    client.setTimeout(10000, () => done(0, "timeout"));
    const req = client.request({ ":method": "POST", ":path": `/3/device/${token}`, ...headers });
    let status = 0;
    let data = "";
    req.setEncoding("utf8");
    req.on("response", (h) => (status = Number(h[":status"]) || 0));
    req.on("data", (c: string) => (data += c));
    req.on("end", () => {
      let reason = "";
      try {
        reason = data ? (JSON.parse(data) as { reason?: string }).reason ?? "" : "";
      } catch {}
      done(status, reason);
    });
    req.on("error", (e) => done(0, e.message));
    req.end(body);
  });
}

const bundleId = () => process.env.APNS_BUNDLE_ID || "com.politiqueci.app";

// These get through Focus modes on iPhone (the app has the Time Sensitive Notifications
// entitlement). Kept short on purpose: people turn the permission off when it is overused.
const TIME_SENSITIVE = new Set(["call", "message", "alert"]);

export async function sendApns(token: string, m: NativeMessage): Promise<NativeResult> {
  return apnsSend(
    token,
    {
      "apns-topic": bundleId(),
      "apns-push-type": "alert",
      "apns-priority": m.urgent ? "10" : "5",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + m.ttlSeconds),
      "apns-collapse-id": m.tag.slice(0, 64),
    },
    {
      aps: {
        alert: { title: m.title, body: m.body },
        sound: "default",
        // How iOS stacks them: one stack per conversation, one for calls, one for everything else
        // (like X or Facebook). apns-collapse-id above still makes a newer push replace an older one.
        "thread-id": m.type === "message" ? m.tag : m.type === "call" || m.call ? "calls" : "activity",
        "interruption-level": TIME_SENSITIVE.has(m.type) ? "time-sensitive" : "active",
        // A message gets "Répondre" and "Marquer comme lu" (the app registers the category:
        // mobile/ios/App/App/NotificationActions.swift; they call /api/app/reply and /api/app/read).
        ...(m.type === "message" ? { category: "message" } : {}),
        ...(typeof m.badge === "number" ? { badge: m.badge } : {}),
        // Lets the app's notification extension add the sender's photo (or the post's photo)
        // before iOS shows it. Without a photo nothing is changed, so nothing is asked.
        // Messages always pass through it: it also tells the site the message arrived (second tick).
        ...(m.sender?.avatar || m.image || m.type === "message" ? { "mutable-content": 1 } : {}),
      },
      url: m.url,
      type: m.type,
      ...(m.sender ? { sender: m.sender } : {}),
      ...(m.image ? { image: m.image } : {}),
    },
  );
}

/**
 * VoIP push (PushKit) for an incoming call, or for its end. The app must show every VoIP push
 * to CallKit, so this is sent once per call to ring, and once more to stop.
 */
export function voipPayload(m: NativeMessage) {
  const c = m.call!;
  return c.ringing
    ? { type: "call", call_id: c.id, caller: c.caller, video: c.video ? "1" : "0", url: m.url }
    : { type: "call_cancel", call_id: c.id, caller: c.caller, video: c.video ? "1" : "0", url: m.url };
}

export async function sendVoip(token: string, m: NativeMessage): Promise<NativeResult> {
  if (!m.call) return "error";
  return apnsSend(
    token,
    {
      "apns-topic": `${bundleId()}.voip`,
      "apns-push-type": "voip",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + (m.call.ringing ? m.ttlSeconds : 30)),
    },
    voipPayload(m),
  );
}

async function apnsSend(token: string, extra: Record<string, string>, payload: unknown): Promise<NativeResult> {
  if (!apnsConfigured()) return "error";
  try {
    const headers: Record<string, string> = { authorization: `bearer ${apnsToken()}`, "content-type": "application/json", ...extra };
    const body = JSON.stringify(payload);
    const env = process.env.APNS_ENV;
    const hosts = env === "sandbox" ? ["api.sandbox.push.apple.com"] : env === "production" ? ["api.push.apple.com"] : ["api.push.apple.com", "api.sandbox.push.apple.com"];
    let last = { status: 0, reason: "" };
    for (const host of hosts) {
      last = await apnsRequest(host, token, headers, body);
      if (last.status === 200) return "ok";
      // A development build's token is refused by production (and the reverse): try the other one.
      if (last.reason !== "BadDeviceToken") break;
    }
    if (last.status === 410 || last.reason === "Unregistered" || last.reason === "BadDeviceToken" || last.reason === "DeviceTokenNotForTopic") return "gone";
    console.error("apns failed", last.status, last.reason);
    return "error";
  } catch (e) {
    console.error("apns failed", (e as Error).message);
    return "error";
  }
}

// ---------------------------------------------------------------------------
// Live Activities (iPhone Lock Screen and Dynamic Island): "X est en direct".
// The app registers two kinds of tokens (mobile/ios/App/App/LiveActivities.swift, through
// /api/app/live-activity), kept in push_subscriptions like the other devices:
//   https://native.invalid/ios-la-start/<token>          starts a card on that iPhone (iOS 17.2+)
//   https://native.invalid/ios-la/<live id>/<token>       updates or ends the card of one live
// The keys of `attributes` and `content-state` are the Swift names in
// mobile/ios/App/Shared/PolitiqueLive.swift: change both together.
// ---------------------------------------------------------------------------

export const LA_START = `${NATIVE_PREFIX}ios-la-start/`;
export const LA_LIVE = `${NATIVE_PREFIX}ios-la/`;
export const isLiveActivityEndpoint = (endpoint: string) => endpoint.startsWith(LA_START) || endpoint.startsWith(LA_LIVE);

export type LiveCard = { liveId: string; postId: string; host: string; handle: string; title: string; started: number };
export type LiveCardState = { viewers: number; ended: boolean };

/** The APNs body of a Live Activity push (exported for the tests). */
export function liveActivityPayload(
  event: "start" | "update" | "end",
  state: LiveCardState,
  opts: { card?: LiveCard; alert?: { title: string; body: string }; now?: number } = {},
) {
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  return {
    aps: {
      timestamp: now,
      event,
      "content-state": state,
      ...(event === "start" && opts.card
        ? {
            "attributes-type": "PolitiqueLiveAttributes",
            attributes: opts.card,
            // A live lasts at most 4 hours (LIVE_MAX_SECONDS): past that the card is greyed out.
            "stale-date": now + 4 * 3600,
          }
        : {}),
      ...(opts.alert ? { alert: { title: opts.alert.title, body: opts.alert.body }, sound: "default" } : {}),
      // Once over, it leaves the Dynamic Island at once and the Lock Screen after a minute ("Terminé").
      ...(event === "end" ? { "dismissal-date": now + 60 } : {}),
    },
  };
}

export async function sendLiveActivity(endpoint: string, payload: ReturnType<typeof liveActivityPayload>): Promise<NativeResult> {
  const token = endpoint.startsWith(LA_START) ? endpoint.slice(LA_START.length) : endpoint.split("/").pop() ?? "";
  if (!/^[0-9a-f]{32,256}$/i.test(token)) return "gone";
  return apnsSend(
    token,
    {
      "apns-topic": `${bundleId()}.push-type.liveactivity`,
      "apns-push-type": "liveactivity",
      // Viewer counts are low priority (iOS budgets them); starting and ending are shown at once.
      "apns-priority": payload.aps.event === "update" ? "5" : "10",
      // The end must reach a phone that was off for the night; a start or a count is soon worthless.
      "apns-expiration": String(Math.floor(Date.now() / 1000) + (payload.aps.event === "end" ? 24 * 3600 : payload.aps.event === "start" ? 600 : 3600)),
    },
    payload,
  );
}

export async function sendNative(endpoint: string, m: NativeMessage): Promise<NativeResult> {
  const n = parseNative(endpoint);
  if (!n) return "error";
  if (n.platform === "android") return sendFcm(n.token, m);
  return n.platform === "ios-voip" ? sendVoip(n.token, m) : sendApns(n.token, m);
}
