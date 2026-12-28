import { after, NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { closeOverCards } from "@/lib/live-activity";
import { LA_LIVE, LA_START } from "@/lib/native-push";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * The iPhone app's Live Activity tokens (mobile/ios/App/App/LiveActivities.swift), with the
 * device token (Authorization: Bearer pq1...). Body, one of:
 *   { start: "<hex>" }                  this iPhone can be sent "X est en direct" cards (iOS 17.2+)
 *   { live: "<live id>", token: "<hex>" } the card of that live on this iPhone, to update or end it
 * Kept in push_subscriptions like the other devices (see lib/native-push.ts, Live Activities).
 */
const HEX = /^[0-9a-f]{32,256}$/i;
const UUID = /^[0-9a-f-]{36}$/i;
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return no("signed_out", 401);
  const body = (await req.json().catch(() => null)) as { start?: unknown; live?: unknown; token?: unknown } | null;
  let endpoint: string | null = null;
  if (typeof body?.start === "string" && HEX.test(body.start)) endpoint = `${LA_START}${body.start.toLowerCase()}`;
  else if (typeof body?.live === "string" && UUID.test(body.live) && typeof body.token === "string" && HEX.test(body.token)) endpoint = `${LA_LIVE}${body.live.toLowerCase()}/${body.token.toLowerCase()}`;
  if (!endpoint) return no("invalid", 400);
  if (!(await withinLimits(["app-live-activity", uid, 60, 3600]))) return no("rate", 429);
  const db = createServiceClient();
  if (!db) return no("unavailable", 503);
  const { data: me, error: meError } = await db.from("profiles").select("id").eq("id", uid).maybeSingle();
  if (meError) return no("unavailable", 503);
  if (!me) return no("signed_out", 401);
  // An old start token (iOS replaced it) is removed the first time Apple refuses it (lib/push.ts).
  const { error } = await db
    .from("push_subscriptions")
    .upsert({ user_id: uid, endpoint, p256dh: "ios-la", auth: "native", user_agent: "PolitiqueApp/1.0 LiveActivity" }, { onConflict: "endpoint" });
  if (error) return no("unavailable", 503);
  if (typeof body?.live === "string") {
    // The live may have ended before this card could give its token: close it now. Read after the
    // token is kept, so an ending at this very moment is seen by one side or the other. `over` lets
    // the app close the card by itself, without waiting for the push.
    const { data: live, error: unknown } = await db.from("lives").select("status").eq("id", body.live.toLowerCase()).maybeSingle();
    if (!unknown && (live as { status: string } | null)?.status !== "live") {
      after(() => closeOverCards(uid));
      return NextResponse.json({ ok: true, over: true });
    }
  }
  return NextResponse.json({ ok: true });
}
