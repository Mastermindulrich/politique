"use server";

import { createClient } from "@/lib/supabase/server";

/**
 * "This member is here": one row per member per day (activity_days), used for DAU/WAU/MAU and
 * "online now" in the owner's command center. Nothing about what they read or do is stored.
 * Never throws: a failed ping must not disturb the page.
 */
export async function pingActivity(platform: string) {
  try {
    const supabase = await createClient();
    // A session that ended in an open tab (refresh token gone) would call as a visitor and be refused.
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    await supabase.rpc("touch_activity", { p_platform: platform === "ios" || platform === "android" ? platform : "web" });
  } catch {
    // the table may not exist yet (migration 0018), or the member signed out
  }
}
