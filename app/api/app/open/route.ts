import { after, NextResponse, type NextRequest } from "next/server";
import { issueAppToken } from "@/lib/app-token";
import { closeOverCards } from "@/lib/live-activity";
import { clientNetwork, withinLimits } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";
import { isTestDevice } from "@/lib/test-device";
import { createServiceClient, getSelfViewer as getViewer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Called by the iPhone and Android apps each time they open or come back to the front
 * (app/components/shell/app-update.tsx). It does two things:
 *  - remembers which build this install runs (table app_installs), for the owner's count;
 *  - answers whether that build is below the minimum the owner set, and where to update.
 * Works signed out too, so the update screen also stops visitors on an old build.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const platform = body?.platform === "ios" || body?.platform === "android" ? body.platform : null;
  const build = typeof body?.build === "number" && Number.isInteger(body.build) && body.build >= 0 && body.build < 1e9 ? body.build : null;
  const install = typeof body?.install === "string" && /^[A-Za-z0-9-]{8,64}$/.test(body.install) ? body.install : null;
  const version = typeof body?.version === "string" ? body.version.slice(0, 32) : "";
  if (!platform || build === null) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const [settings, viewer] = await Promise.all([getSettings(), getViewer().catch(() => null)]);
  const u = settings.app_update;
  const min = platform === "ios" ? u.ios_min : u.android_min;

  // Also in the server log, so builds can be counted from Vercel even before the table exists.
  console.log(`app-open ${platform} ${version} (${build}) u=${viewer ? viewer.id.slice(0, 8) : "anon"}`);
  // Open to visitors (the update screen must work signed out): the answer is always given, but one
  // network address cannot write install rows without end.
  // An emulator (CI smoke test) gets the same answer but is not counted as an install.
  if (install && !isTestDevice(req.headers.get("user-agent")) && (await withinLimits(["app-open", await clientNetwork(req), 120, 600]))) {
    const db = createServiceClient();
    if (db) {
      const row: Record<string, unknown> = { install_id: install, platform, version, build, last_seen: new Date().toISOString() };
      // A signed-out open keeps the member the install was last used by.
      if (viewer) row.user_id = viewer.id;
      await db.from("app_installs").upsert(row, { onConflict: "install_id" }).then(
        () => {},
        () => {},
      );
    }
  }

  // A live's card left on this iPhone after the live ended leaves now.
  if (viewer && platform === "ios") after(() => closeOverCards(viewer.id).catch(() => 0));

  return NextResponse.json({
    required: min > 0 && build < min,
    min,
    url: platform === "ios" ? u.ios_url : u.android_url,
    // For the widgets and the share sheet, which cannot see the web view's login (lib/app-token.ts).
    // Null signed out: the app then erases the one it kept.
    deviceToken: viewer ? issueAppToken(viewer.id) : null,
    // The member's language, for the share sheet and the widgets' empty states (not the phone's).
    lang: viewer?.lang ?? null,
    // Android: how much the app does ahead of a cold start (mobile/android Start.java). "full" by
    // default; the Vercel variable ANDROID_START can turn it down to "lite" (no page fetched ahead)
    // or "off" for every installed app, without a new build.
    ...(platform === "android" ? { start: process.env.ANDROID_START === "off" ? "off" : process.env.ANDROID_START === "lite" ? "lite" : "full" } : {}),
  });
}
