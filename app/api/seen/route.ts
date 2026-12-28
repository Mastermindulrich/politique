import { NextResponse, type NextRequest } from "next/server";
import { markRead } from "@/lib/data/messages";
import { createClient, getViewer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What the reader has just seen (lib/tell-seen.ts): posts, for their view count, or a conversation,
 * for its unread dot and the sender's ticks; or simply that the member is here. The database decides what this session may record.
 *
 * A plain address and not a server action: while an action waits for its answer, Next's router
 * throws it away at the next tap and loads the screen a second time from scratch, forgetting every
 * screen the phone had in memory. These calls leave by themselves as screens open, so they met
 * the member's next tap all the time.
 */
export async function POST(req: NextRequest) {
  const text = await req.text();
  if (text.length > 4000) return new NextResponse(null, { status: 413 });
  let body: { posts?: unknown; conversation?: unknown; here?: unknown } | null = null;
  try {
    body = JSON.parse(text);
  } catch {}
  const posts = Array.isArray(body?.posts) ? body.posts.filter((x): x is string => typeof x === "string" && UUID.test(x)).slice(0, 50) : [];
  const conversation = typeof body?.conversation === "string" && UUID.test(body.conversation) ? body.conversation : null;
  const here = typeof body?.here === "string" ? (body.here === "ios" || body.here === "android" ? body.here : "web") : null;
  if (!posts.length && !conversation && !here) return new NextResponse(null, { status: 400 });
  // The member's own page only: another site cannot record anything in their name.
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return new NextResponse(null, { status: 403 });
  const supabase = await createClient();
  if (posts.length) await supabase.rpc("record_views", { ids: posts });
  // One row per member per day (activity_days), for the owner's counts of members present. Nothing
  // about what they read or do. A session that ended in an open tab would be refused: not asked.
  if (here && (await supabase.auth.getSession()).data.session) await supabase.rpc("touch_activity", { p_platform: here });
  if (conversation) {
    const viewer = await getViewer();
    if (!viewer) return new NextResponse(null, { status: 401 });
    await markRead(supabase, conversation, viewer.id, viewer.read_receipts !== false);
  }
  return new NextResponse(null, { status: 204 });
}
