"use server";

import { revalidatePath } from "next/cache";
import { createServiceClient, getViewerNotActing } from "@/lib/supabase/server";

/**
 * What Apple's Declared Age Range said about the member (iPhone app 1.0.1+, see
 * app/components/shell/age-check.tsx): kept on the account (app_metadata.age_range), never a
 * birth date. Members are 16 or over (rules, section 10). "teen" (and "minor", what builds before
 * 1.0.2 answer for anyone under 18) turns on the protections for under-18s and has the birth date
 * asked if we do not have it; "under16" closes the account until support has looked. Both go to
 * the moderation log.
 */
export async function recordAgeRange(status: string): Promise<{ ok: boolean }> {
  if (!["adult", "teen", "minor", "under16", "declined", "unknown"].includes(status)) return { ok: false };
  const viewer = await getViewerNotActing();
  const db = createServiceClient();
  if (!viewer || !db) return { ok: false };
  const { data } = await db.auth.admin.getUserById(viewer.id);
  if (!data?.user) return { ok: false };
  const meta = (data.user.app_metadata ?? {}) as Record<string, unknown>;
  const up = await db.auth.admin.updateUserById(viewer.id, { app_metadata: { ...meta, age_range: { status, source: "apple", at: new Date().toISOString() } } });
  if (up.error) return { ok: false };
  if (status === "declined" || status === "unknown") return { ok: true };
  const { error } = await db.rpc("record_age_signal", { uid: viewer.id, status });
  if (error) return { ok: false };
  if (status !== "adult") {
    await db.from("admin_log").insert({ actor_id: viewer.id, action: status === "under16" ? "age_range_under16" : "age_range_minor", target_user_id: viewer.id, details: { source: "apple_declared_age_range" } });
    revalidatePath("/", "layout");
  }
  return { ok: true };
}
