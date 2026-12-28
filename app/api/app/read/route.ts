import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { badgeFor, markReadFor, readBody } from "@/lib/app-messages";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * "Marquer comme lu" on a message notification, with the app closed (iPhone:
 * mobile/ios/App/App/NotificationActions.swift; Android: its notification action). Body
 * { conversation }. The same marks as opening the conversation: read, no longer marked unread,
 * the read receipt if the member sends them, and delivered.
 *
 * 200 { ok, badge }; errors { error } with 400, 401, 403, 429 or 503.
 */
export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  const body = readBody(await req.json().catch(() => null), false);
  if ("status" in body) return NextResponse.json({ error: body.error }, { status: body.status });
  if (!(await withinLimits(["app-read", uid, 60, 60]))) return NextResponse.json({ error: "rate" }, { status: 429 });

  const { data: profile, error } = await db.from("profiles").select("id").eq("id", uid).maybeSingle();
  // "signed_out" makes the phone forget the account: never the answer to a database that is slow.
  if (error) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!profile) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  // Only the member's own row is written (the update is filtered on them): no row, not a member.
  if (!(await markReadFor(db, uid, body.cid))) return NextResponse.json({ error: "not_member" }, { status: 403 });
  return NextResponse.json({ ok: true, badge: await badgeFor(db, uid) });
}
