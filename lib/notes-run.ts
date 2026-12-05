import { createServiceClient } from "@/lib/supabase/server";
import { scoreNotes, type Rating } from "@/lib/notes-scorer";

/**
 * Scores every Note de contexte again and saves what changed (0023_context_notes.sql). Runs after
 * a rating, at most once every 3 minutes, and once a day from the cron. Returns how many notes
 * changed, or null when it did not run.
 */
export async function runNotesScoring({ force = false } = {}): Promise<{ scored: number; changed: number } | null> {
  const svc = createServiceClient();
  if (!svc) return null;
  // Claim the turn: only one run at a time, and not more than once every 3 minutes.
  let claim = svc.from("notes_scoring").update({ ran_at: new Date().toISOString() }).eq("id", 1);
  if (!force) claim = claim.lt("ran_at", new Date(Date.now() - 3 * 60_000).toISOString());
  const { data: claimed, error: claimErr } = await claim.select("id");
  if (claimErr || !claimed?.length) return null;

  const ratings: Rating[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("note_ratings").select("note_id, rater_id, value").order("note_id").order("rater_id").range(from, from + 999);
    if (error) return null;
    for (const r of data ?? []) ratings.push({ note: r.note_id as string, rater: r.rater_id as string, value: Number(r.value) });
    if (!data || data.length < 1000) break;
  }
  const scores = scoreNotes(ratings);

  const notes: { id: string; status: string; rating_count: number; intercept: number | null }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await svc.from("context_notes").select("id, status, rating_count, intercept").order("id").range(from, from + 999);
    if (error) return null;
    notes.push(...((data ?? []) as typeof notes));
    if (!data || data.length < 1000) break;
  }

  const now = new Date().toISOString();
  let changed = 0;
  for (const n of notes) {
    const s = scores.get(n.id);
    const next = s ?? { intercept: 0, factor: 0, count: 0, status: "en_attente" as const };
    const moved = next.status !== n.status || next.count !== n.rating_count || Math.abs((n.intercept ?? 0) - next.intercept) > 0.005;
    if (!moved) continue;
    changed++;
    await svc
      .from("context_notes")
      .update({
        status: next.status,
        intercept: next.intercept,
        factor: next.factor,
        rating_count: next.count,
        scored_at: now,
        ...(next.status === "utile" && n.status !== "utile" ? { shown_since: now } : {}),
        ...(next.status !== "utile" ? { shown_since: null } : {}),
      })
      .eq("id", n.id);
  }
  return { scored: notes.length, changed };
}
