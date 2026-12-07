"use server";

import { z } from "zod";
import { communeById } from "@/lib/ci-geo";
import { OPPORTUNITY_KINDS } from "@/lib/everyday";
import { CATEGORIES, FROM_CATEGORIES, MAX_EXTRA_COMMUNES, type Prefs } from "@/lib/notify";
import { sendTestPush } from "@/lib/push";
import { createClient, getViewer } from "@/lib/supabase/server";

type Result = { ok: true } | { ok: false; error: string };

const flags = z.object(Object.fromEntries(CATEGORIES.map((c) => [c, z.boolean().optional()])) as Record<(typeof CATEGORIES)[number], z.ZodOptional<z.ZodBoolean>>).strict();
const hour = z.number().int().min(0).max(23).nullable();
const from = z.enum(["everyone", "following"]);
const options = z
  .object({
    communes: z.array(z.number().int().positive().max(32767)).max(MAX_EXTRA_COMMUNES).optional(),
    from: z.object(Object.fromEntries(FROM_CATEGORIES.map((c) => [c, from.optional()])) as Record<(typeof FROM_CATEGORIES)[number], z.ZodOptional<typeof from>>).strict().optional(),
    alerts_level: z.enum(["all", "important"]).optional(),
    prices_fuel: z.boolean().optional(),
    prices_gas: z.boolean().optional(),
    prices_always: z.boolean().optional(),
    jobs_kinds: z.array(z.enum(OPPORTUNITY_KINDS)).max(OPPORTUNITY_KINDS.length).optional(),
    jobs_national: z.boolean().optional(),
    quiet_allow: z.object({ calls: z.boolean().optional(), following_messages: z.boolean().optional(), urgent: z.boolean().optional() }).strict().optional(),
  })
  .strict();
const prefsSchema = z.object({
  inapp: flags,
  push: flags,
  sound: z.boolean(),
  previews: z.boolean(),
  quiet_start: hour,
  quiet_end: hour,
  options: options.optional(),
  // A pause lasts a week at most.
  paused_until: z.string().datetime({ offset: true }).nullable().optional(),
});

export async function updateNotificationPrefs(input: Prefs): Promise<Result> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const parsed = prefsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const data = { ...parsed.data };
  if (data.options?.communes) data.options.communes = Array.from(new Set(data.options.communes.filter((id) => communeById.has(id))));
  if (data.paused_until) {
    const until = Date.parse(data.paused_until);
    data.paused_until = until > Date.now() ? new Date(Math.min(until, Date.now() + 7 * 86400_000)).toISOString() : null;
  }
  const supabase = await createClient();
  const row = { user_id: viewer.id, ...data, updated_at: new Date().toISOString() };
  let { error } = await supabase.from("notification_prefs").upsert(row);
  // Before migration 0029 the table has no options / paused_until: keep the rest.
  if (error && /options|paused_until/.test(error.message)) {
    const { options: _o, paused_until: _p, ...rest } = row;
    ({ error } = await supabase.from("notification_prefs").upsert(rest));
  }
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Sends a test notification to every device this member turned push on for. */
export async function sendTestNotification(): Promise<{ ok: boolean; sent: number; configured: boolean }> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, sent: 0, configured: true };
  const r = await sendTestPush(viewer.id, viewer.lang);
  return { ok: r.sent > 0, sent: r.sent, configured: r.configured };
}

/**
 * Removes one notification. The row belongs to the member either way: the delete policy
 * added in 0016 is scoped to user_id, so this can only ever reach their own.
 */
export async function deleteNotification(id: string): Promise<Result> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("notifications").delete().eq("id", id).eq("user_id", viewer.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Empties the list. Messages keep their own notifications, which the Messages tab owns. */
export async function clearNotifications(): Promise<Result> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const supabase = await createClient();
  const { error } = await supabase.from("notifications").delete().eq("user_id", viewer.id).neq("type", "message");
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
