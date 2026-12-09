import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { recentConversations } from "@/lib/app-messages";
import { createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * The conversations the member used last, for Android's share sheet: the phone lists them as
 * people beside the apps, and what is shared goes straight into the one that is tapped
 * (mobile/android: Conversations.java, then ShareActivity.java and /api/app/send).
 *
 * Called by the app's native code with the device token (lib/app-token.ts).
 * 200 { conversations: [{ id, name, avatar, group }] }; errors { error } with 401 or 503.
 */
export async function GET(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const { data: me } = await db.from("profiles").select("id").eq("id", uid).maybeSingle();
  if (!me) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  return NextResponse.json({ conversations: await recentConversations(db, uid) }, { headers: { "Cache-Control": "private, no-store" } });
}
