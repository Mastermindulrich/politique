import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { createClient, createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * A message notification reached a device: the sender's second tick (migration 0026).
 *
 * Called by the iPhone's notification extension (mobile/ios/App/PolitiqueNotificationService) with
 * the app's device token, when the push arrives even with the app closed, and by the website's
 * service worker (public/sw.js) with the member's session cookie. Body: { conversation }.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { conversation?: unknown } | null;
  const cid = typeof body?.conversation === "string" && UUID.test(body.conversation) ? body.conversation : null;
  if (!cid) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const uid = appTokenUser(req);
  if (uid) {
    const db = createServiceClient();
    if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });
    await db.rpc("mark_delivered", { cid, who: uid });
    return new NextResponse(null, { status: 204 });
  }
  // The website: the member's own session; the database decides who they are.
  const supabase = await createClient();
  // No session (signed out, or it ended in an open tab): answer here instead of letting the
  // database refuse a visitor, which only filled its logs with "permission denied".
  if (!(await supabase.auth.getSession()).data.session) return NextResponse.json({ error: "refused" }, { status: 401 });
  const { error } = await supabase.rpc("mark_delivered", { cid });
  if (error) return NextResponse.json({ error: "refused" }, { status: 401 });
  return new NextResponse(null, { status: 204 });
}
