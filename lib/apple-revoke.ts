import { createCipheriv, createDecipheriv, createHmac, createSign, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Only the auth admin API is used: any service client, whatever its schema. */
type Admin = Pick<SupabaseClient, "auth">;

/**
 * Sign in with Apple, account deletion (App Review guideline 5.1.1(v), Apple technote TN3194):
 * when a member who signed in with Apple deletes their account, the app must revoke the Apple
 * tokens through Apple's REST API, so the app disappears from their Apple ID's "Sign in with
 * Apple" list.
 *
 * Supabase hands Apple's refresh token over once, right after the sign-in (session
 * provider_refresh_token). It is kept, encrypted, in the login's app_metadata (only the
 * service role writes there), and sent to https://appleid.apple.com/auth/revoke on deletion.
 *
 * Settings (Vercel): APPLE_SIGNIN_KEY = the .p8 key "POLITIQUE Sign in with Apple" (the whole
 * file, BEGIN/END lines included). APPLE_SIGNIN_KEY_ID, APPLE_TEAM_ID and APPLE_SIGNIN_CLIENT_ID
 * default to this project's values. Without the key, deletion still works and logs that the
 * revocation was skipped.
 */
const KEY_ID = process.env.APPLE_SIGNIN_KEY_ID || "SU5F9369GJ";
const TEAM_ID = process.env.APPLE_TEAM_ID || process.env.APNS_TEAM_ID || "8MAGM65JVY";
const CLIENT_ID = process.env.APPLE_SIGNIN_CLIENT_ID || "com.politiqueci.web";
const FIELD = "apple_rt";

function secret(): Buffer | null {
  const base = process.env.APP_TOKEN_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) return null;
  return createHmac("sha256", base).update("politique-apple-refresh-token-v1").digest();
}

function seal(text: string, k: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}

function open(sealed: string, k: Buffer): string | null {
  try {
    const [iv, tag, body] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", k, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(body), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Keeps the Apple refresh token of a sign-in (called from /auth/confirm). Never throws. */
export async function keepAppleToken(admin: Admin, userId: string, refreshToken: string | null | undefined) {
  const k = secret();
  if (!k || !refreshToken) return;
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    const current = (data.user?.app_metadata ?? {}) as Record<string, unknown>;
    await admin.auth.admin.updateUserById(userId, { app_metadata: { ...current, [FIELD]: seal(refreshToken, k) } });
  } catch (e) {
    console.log("apple-token keep failed", String(e).slice(0, 200));
  }
}

/** The short-lived client secret Apple asks for: a JWT signed with the .p8 key (ES256). */
function clientSecret(): string | null {
  const pem = process.env.APPLE_SIGNIN_KEY?.replace(/\\n/g, "\n").trim();
  if (!pem) return null;
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = enc({ alg: "ES256", kid: KEY_ID });
  const claims = enc({ iss: TEAM_ID, iat: now, exp: now + 300, aud: "https://appleid.apple.com", sub: CLIENT_ID });
  const sig = createSign("SHA256").update(`${head}.${claims}`).sign({ key: pem, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${head}.${claims}.${sig}`;
}

/**
 * Revokes the member's Apple sign-in before their account is deleted. Returns what happened, for
 * the log line; never blocks the deletion.
 */
export async function revokeApple(admin: Admin, userId: string): Promise<"revoked" | "none" | "no-key" | "failed"> {
  try {
    const { data } = await admin.auth.admin.getUserById(userId);
    const user = data.user;
    const usedApple = (user?.identities ?? []).some((i) => i.provider === "apple");
    if (!user || !usedApple) return "none";
    const k = secret();
    const sealed = (user.app_metadata as Record<string, unknown> | undefined)?.[FIELD];
    const token = k && typeof sealed === "string" ? open(sealed, k) : null;
    if (!token) return "none";
    const cs = clientSecret();
    if (!cs) return "no-key";
    const res = await fetch("https://appleid.apple.com/auth/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: cs, token, token_type_hint: "refresh_token" }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? "revoked" : "failed";
  } catch {
    return "failed";
  }
}
