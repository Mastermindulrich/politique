import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The app's device token: lets the iPhone widgets and the share sheet (native code outside the web
 * view, with no access to its login cookies) act for the member who is signed in to the app.
 *
 *   pq1.<user id>.<expiry, unix seconds>.<HMAC-SHA256>
 *
 * Issued by /api/app/open to a signed-in app on every launch, kept in the iPhone's keychain
 * (PolitiqueShell.setDeviceToken), erased there on sign-out. It can read the widget data and
 * publish a post or reply, nothing else. Signed with a key derived from the service role key, so it
 * needs no secret of its own; rotating that key revokes every token.
 */
const DAYS = 60;

function key() {
  const base = process.env.APP_TOKEN_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) return null;
  return createHmac("sha256", base).update("politique-app-device-token-v1").digest();
}

function sign(payload: string, k: Buffer) {
  return createHmac("sha256", k).update(payload).digest("base64url");
}

export function issueAppToken(userId: string): string | null {
  const k = key();
  if (!k) return null;
  const payload = `pq1.${userId}.${Math.floor(Date.now() / 1000) + DAYS * 86_400}`;
  return `${payload}.${sign(payload, k)}`;
}

/** The member a token stands for, or null when it is forged, malformed or expired. */
export function verifyAppToken(token: string | null | undefined): string | null {
  const k = key();
  if (!k || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "pq1") return null;
  const [, uid, exp, sig] = parts;
  if (!/^[0-9a-f-]{36}$/i.test(uid) || !/^\d{9,11}$/.test(exp)) return null;
  if (Number(exp) * 1000 < Date.now()) return null;
  const want = Buffer.from(sign(`pq1.${uid}.${exp}`, k));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return uid;
}

/** "Authorization: Bearer <token>" of a request from the native code. */
export function appTokenUser(req: Request): string | null {
  const h = req.headers.get("authorization") || "";
  return verifyAppToken(h.startsWith("Bearer ") ? h.slice(7).trim() : null);
}

/**
 * A short signed value for the app (an App Attest challenge): `<random>.<expiry>.<HMAC>` with the
 * same key as the device token, but its own purpose, so one can never pass for the other.
 */
export function issueAppNonce(purpose: string, seconds = 300): string | null {
  const k = key();
  if (!k) return null;
  const payload = `${randomBytes(18).toString("base64url")}.${Math.floor(Date.now() / 1000) + seconds}`;
  return `${payload}.${sign(`${purpose}.${payload}`, k)}`;
}

export function verifyAppNonce(purpose: string, nonce: string | null | undefined): boolean {
  const k = key();
  if (!k || typeof nonce !== "string" || nonce.length > 120) return false;
  const parts = nonce.split(".");
  if (parts.length !== 3 || !/^\d{9,11}$/.test(parts[1]) || Number(parts[1]) * 1000 < Date.now()) return false;
  const want = Buffer.from(sign(`${purpose}.${parts[0]}.${parts[1]}`, k));
  const got = Buffer.from(parts[2]);
  return want.length === got.length && timingSafeEqual(want, got);
}
