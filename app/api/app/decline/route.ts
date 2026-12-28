import { NextResponse, type NextRequest } from "next/server";
import { declineCall, readDecline } from "@/lib/app-calls";
import { appTokenUser } from "@/lib/app-token";
import { broadcast, inboxTopic } from "@/lib/calls";
import { silenceOwnPhones } from "@/lib/push";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * "Refuser" on a ringing call's notification, with the app closed (Android: CallActionReceiver.java).
 * Body { call, conversation, busy? } (`busy`: the phone was already on a call). Tells the caller (lib/app-calls.ts).
 *
 * 200 { ok }; errors { error } with 400, 401, 403, 429 or 503.
 */
export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  const ids = readDecline(await req.json().catch(() => null));
  if ("status" in ids) return NextResponse.json({ error: ids.error }, { status: ids.status });
  if (!(await withinLimits(["app-decline", uid, 60, 600]))) return NextResponse.json({ error: "rate" }, { status: 429 });

  const refused = await declineCall(db, uid, ids, { broadcast, inbox: inboxTopic(uid), silence: (call) => silenceOwnPhones(uid, call) });
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
  return NextResponse.json({ ok: true });
}
