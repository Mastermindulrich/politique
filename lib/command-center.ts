"use server";

import { createClient, getViewer } from "@/lib/supabase/server";

/**
 * The owner's command center (/controle). Owner only: checked here and again by the database
 * (owner_dashboard / owner_activity raise "forbidden" for anyone else).
 *
 * Privacy (Ulrich, 2026-12-05): private messages and calls only ever come back as totals. No
 * message text, no sender, no conversation, no caller or callee reaches this file.
 */

type N = number;
export type Dashboard = {
  at: string;
  people: { members: N; new_24h: N; new_7d: N; new_30d: N; online: N; dau: N; wau: N; mau: N; app_today: N; verified: N; suspended: N; staff: N; codes_24h: N };
  content: { posts: N; posts_24h: N; replies: N; replies_24h: N; likes: N; likes_24h: N; reposts: N; reposts_24h: N; follows: N; follows_24h: N; bookmarks: N; interpellations: N; interpellations_24h: N; propositions: N; propositions_24h: N; barometer_7d: N };
  moderation: { open_reports: N; reports_24h: N; pending_verifs: N; actions_7d: N; hidden_posts: N };
  offices: { total: N; accounts: N; claimed: N };
  push: { devices: N; members: N; ios: N; android: N; web: N };
  messages: { total: N; last_24h: N; last_7d: N; media_24h: N; reactions_24h: N; senders_24h: N; conversations: N; active_conv_24h: N };
  calls: { total: N; live: N; last_24h: N; last_7d: N; video_7d: N; voice_7d: N; answered_7d: N; missed_7d: N; failed_7d: N; minutes_7d: N; avg_s_7d: N };
  series: { day: string; signups: N; posts: N; messages: N; calls: N; active: N }[];
};

export type ActivityKind = "signup" | "post" | "reply" | "quote" | "like" | "repost" | "follow" | "report" | "verification" | "interpellation" | "proposition" | "moderation" | "admin";
export type Activity = {
  kind: ActivityKind;
  at: string;
  actor_id: string | null;
  actor_handle: string | null;
  actor_name: string | null;
  actor_avatar: string | null;
  target_handle: string | null;
  ref_id: string | null;
  snippet: string | null;
};

export type Snapshot = { ok: true; dashboard: Dashboard; activity: Activity[] } | { ok: false; error: "forbidden" | "pending" };

/** Counters plus what happened since `since` (default: the last 24 hours). */
export async function commandCenterSnapshot(since?: string | null): Promise<Snapshot> {
  const viewer = await getViewer();
  if (!viewer?.is_owner) return { ok: false, error: "forbidden" };
  const from = since && !Number.isNaN(Date.parse(since)) ? new Date(since).toISOString() : new Date(Date.now() - 86_400_000).toISOString();
  const supabase = await createClient();
  const [d, a] = await Promise.all([
    supabase.rpc("owner_dashboard"),
    supabase.rpc("owner_activity", { since: from, lim: since ? 80 : 60 }),
  ]);
  // Before migration 0018 is applied the functions do not exist yet.
  if (d.error || a.error) {
    if (d.error) console.error("owner_dashboard", d.error.message);
    return { ok: false, error: /forbidden/.test(d.error?.message ?? "") ? "forbidden" : "pending" };
  }
  return { ok: true, dashboard: d.data as Dashboard, activity: (a.data ?? []) as Activity[] };
}
