import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { recentConversations, shareTargets } from "@/lib/app-messages";
import { orNull } from "@/lib/must-read";
import { createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * The conversations the member used last, for Android's share sheet: the phone lists them as
 * people beside the apps, and what is shared goes straight into the one that is tapped
 * (mobile/android: Conversations.java, then ShareActivity.java and /api/app/send).
 *
 * With ?limit= (up to 100) and an optional ?q= search, the longer list of the share sheet's own
 * "send to a chat" picker (iPhone: PolitiqueShare; Android: ShareActivity), with @handles and the
 * size of groups. Without them, the six Android keeps as people, unchanged.
 *
 * Called by the app's native code with the device token (lib/app-token.ts).
 * 200 { conversations: [{ id, name, avatar, group, handle?, members? }] }; errors { error } with 401 or 503.
 */
export async function GET(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const { data: me, error } = await db.from("profiles").select("id").eq("id", uid).maybeSingle();
  // "signed_out" makes the phone forget the account: never the answer to a database that is slow.
  if (error) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!me) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const params = req.nextUrl.searchParams;
  const limit = Number(params.get("limit"));
  const q = (params.get("q") ?? "").slice(0, 60);
  const conversations = await orNull(limit > 0 || q ? shareTargets(db, uid, { max: Math.min(100, Math.max(1, Math.floor(limit) || 50)), q }) : recentConversations(db, uid));
  if (!conversations) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  return NextResponse.json({ conversations }, { headers: { "Cache-Control": "private, no-store" } });
}
