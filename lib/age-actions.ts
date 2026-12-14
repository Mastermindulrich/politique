"use server";

import { createServiceClient, getViewerNotActing } from "@/lib/supabase/server";

/**
 * What Apple's Declared Age Range said about the member (iPhone app 1.0.1+, see
 * app/components/shell/age-check.tsx): kept on the account (app_metadata.age_range), never a
 * birth date. POLITIQUE is for people 18 and over (rules, section 10): "minor" also goes to the
 * moderation log so staff can look at the account; nothing is suspended automatically.
 */
export async function recordAgeRange(status: string): Promise<{ ok: boolean }> {
  if (!["adult", "minor", "declined", "unknown"].includes(status)) return { ok: false };
  const viewer = await getViewerNotActing();
  const db = createServiceClient();
  if (!viewer || !db) return { ok: false };
  const { data } = await db.auth.admin.getUserById(viewer.id);
  if (!data?.user) return { ok: false };
  const meta = (data.user.app_metadata ?? {}) as Record<string, unknown>;
  const up = await db.auth.admin.updateUserById(viewer.id, { app_metadata: { ...meta, age_range: { status, source: "apple", at: new Date().toISOString() } } });
  if (status === "minor") {
    await db.from("admin_log").insert({ actor_id: viewer.id, action: "age_range_minor", target_user_id: viewer.id, details: { source: "apple_declared_age_range" } });
  }
  return { ok: !up.error };
}
