import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { badgeFor, canSend, markReadFor, messageIdFor, readBody, TAKEN } from "@/lib/app-messages";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * "Répondre" on a message notification: the text typed in the banner becomes a message of the
 * member signed in to the app, even with the app closed (iPhone: mobile/ios/App/App/
 * NotificationActions.swift; Android: its inline reply). Body { conversation, text, key? }.
 *
 * The service role writes it, so lib/app-messages.ts canSend checks first what the database's
 * insert policies would, and the pace is the one rate_messages gives the app (30 a minute, 500 an
 * hour; that trigger lets the service role through). It is a plain text message like one typed in
 * the app, so trg_messages notifies and pushes it to the other members as usual. Sending also
 * marks the conversation read.
 *
 * `key` (Android, ReplyQueue.java) makes sending again safe: see messageIdFor.
 *
 * 200 { ok, id, badge }; errors { error } with 400, 401, 403, 429 or 503.
 */
export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  const json = await req.json().catch(() => null);
  const body = readBody(json, true);
  if ("status" in body) return NextResponse.json({ error: body.error }, { status: body.status });
  const { cid, text } = body;

  const refused = await canSend(db, uid, cid);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
  if (!(await withinLimits(["app-reply", uid, 30, 60], ["app-reply-hour", uid, 500, 3600]))) return NextResponse.json({ error: "rate" }, { status: 429 });

  const mine = messageIdFor(uid, cid, (json as { key?: unknown }).key);
  const { data, error } = await db
    .from("messages")
    .insert({ ...(mine ? { id: mine } : {}), conversation_id: cid, sender_id: uid, text, media: [] })
    .select("id")
    .single();
  // Sent already, and only the answer was lost: say so again.
  if (mine && error?.code === TAKEN) return NextResponse.json({ ok: true, id: mine, badge: await badgeFor(db, uid) });
  if (error || !data) {
    console.error("app-reply refused", error?.code, error?.message);
    return NextResponse.json({ error: "refused" }, { status: 403 });
  }
  await markReadFor(db, uid, cid);
  const id = (data as { id: string }).id;
  console.log(`app-reply u=${uid.slice(0, 8)} c=${cid.slice(0, 8)} m=${id.slice(0, 8)}`);
  return NextResponse.json({ ok: true, id, badge: await badgeFor(db, uid) });
}
