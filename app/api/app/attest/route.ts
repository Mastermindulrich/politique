import { NextResponse, type NextRequest } from "next/server";
import { verifyAttestation } from "@/lib/app-attest";
import { appTokenUser, issueAppNonce, verifyAppNonce } from "@/lib/app-token";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Apple App Attest for the iPhone app (mobile/ios/App/App/PolitiqueApplePlugin.swift), once per
 * install, with the device token (Authorization: Bearer pq1...):
 *   GET  -> { challenge }                    a signed value good for 5 minutes
 *   POST { keyId, attestation, challenge }   -> { ok: true } once Apple's certificate checks out
 * The result is kept on the member's account (app_metadata.app_attest: when, key id, public key),
 * which tells moderation that this account uses the genuine app on a real iPhone. Nothing is
 * refused to members without it: the website and older app builds keep working the same.
 */
const PURPOSE = "app-attest";
const no = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return no("signed_out", 401);
  if (!(await withinLimits(["app-attest", uid, 10, 3600]))) return no("rate", 429);
  const challenge = issueAppNonce(PURPOSE);
  if (!challenge) return no("unavailable", 503);
  return NextResponse.json({ challenge }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return no("signed_out", 401);
  const body = (await req.json().catch(() => null)) as { keyId?: unknown; attestation?: unknown; challenge?: unknown } | null;
  const { keyId, attestation, challenge } = body ?? {};
  if (typeof keyId !== "string" || typeof attestation !== "string" || typeof challenge !== "string" || keyId.length > 64 || attestation.length > 20_000) return no("invalid", 400);
  if (!verifyAppNonce(PURPOSE, challenge)) return no("challenge", 400);
  if (!(await withinLimits(["app-attest-post", uid, 10, 3600]))) return no("rate", 429);

  const r = verifyAttestation(attestation, challenge, keyId, { allowDevelopment: process.env.APP_ATTEST_DEV === "1" });
  if (!r.ok) {
    console.error("app attest refused", r.why);
    return no(r.why, 400);
  }
  const db = createServiceClient();
  if (!db) return no("unavailable", 503);
  const { data, error } = await db.auth.admin.getUserById(uid);
  // Only "no such account" is signed out; an auth server that did not answer is not.
  if (error && error.status !== 404) return no("unavailable", 503);
  if (!data?.user) return no("signed_out", 401);
  const meta = (data.user.app_metadata ?? {}) as Record<string, unknown>;
  const prev = (meta.app_attest ?? {}) as { keys?: { id: string; pub: string; at: string }[] };
  // A few installs per member (new phone, reinstall): the newest five keys are kept.
  const keys = [{ id: r.keyId, pub: r.publicKey, at: new Date().toISOString() }, ...(prev.keys ?? []).filter((k) => k.id !== r.keyId)].slice(0, 5);
  const up = await db.auth.admin.updateUserById(uid, { app_metadata: { ...meta, app_attest: { at: keys[0].at, env: r.env, keys } } });
  if (up.error) return no("unavailable", 503);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
