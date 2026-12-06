import { NextResponse, type NextRequest } from "next/server";
import { clientNetwork, withinLimits } from "@/lib/rate-limit";
import { getViewer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Writes one app registration attempt (lib/native.ts reportNative) to the server log: whether the
 * phone has the app's bridge and plugins, the notification permission, whether Apple or Google gave
 * a token and whether it was saved. Never the token itself. Signed-in members only.
 */
export async function POST(req: NextRequest) {
  if (!(await withinLimits(["native-check", await clientNetwork(req), 60, 600]))) return NextResponse.json({ error: "rate" }, { status: 429 });
  const viewer = await getViewer();
  const text = (await req.text().catch(() => "")).slice(0, 2000);
  try {
    JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  console.log(`native-check u=${viewer ? viewer.id.slice(0, 8) : "anon"} ${(req.headers.get("user-agent") || "").slice(0, 120)} ${text}`);
  return NextResponse.json({ ok: true });
}
