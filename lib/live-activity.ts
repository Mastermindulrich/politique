import { createServiceClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/read-all";
import { LA_LIVE, liveActivityPayload, sendLiveActivity, type LiveCard } from "@/lib/native-push";

/**
 * "X est en direct" as a Live Activity on iPhone: a card on the Lock Screen and in the Dynamic
 * Island with a running timer and the number of people watching, that disappears when the live
 * ends. Started by push for followers who have the app (lib/push.ts, with the "X est en direct"
 * notification), updated by the streamer's "still here" (lib/live-server.ts liveBeat) at most
 * every two minutes, ended with the live.
 */

type Svc = NonNullable<ReturnType<typeof createServiceClient>>;

/** The update tokens of a live's cards (one per iPhone that shows it). */
async function cardsOf(svc: Svc, liveId: string) {
  // Every card, page by page: a big live can have more than the 1,000 rows one request returns.
  const { data } = await readAll<{ id: string; endpoint: string }>((from, to) => svc.from("push_subscriptions").select("id, endpoint").like("endpoint", `${LA_LIVE}${liveId}/%`).order("id").range(from, to), { max: 20_000 });
  return data;
}

async function sendAll(svc: Svc, rows: { id: string; endpoint: string }[], payload: ReturnType<typeof liveActivityPayload>) {
  const gone: string[] = [];
  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    const res = await Promise.all(batch.map((r) => sendLiveActivity(r.endpoint, payload)));
    res.forEach((x, k) => x === "gone" && gone.push(batch[k].id));
  }
  if (gone.length) await svc.from("push_subscriptions").delete().in("id", gone);
}

// Per server instance: how recently each live's cards were updated (Apple budgets updates).
const lastUpdate = new Map<string, { at: number; viewers: number }>();

/** From the streamer's "still here": the watching count, every two minutes at most, when it changed. */
export async function updateLiveCards(liveId: string, viewers: number) {
  const prev = lastUpdate.get(liveId);
  if (prev && (Date.now() - prev.at < 120_000 || prev.viewers === viewers)) return;
  lastUpdate.set(liveId, { at: Date.now(), viewers });
  if (lastUpdate.size > 500) lastUpdate.delete(lastUpdate.keys().next().value!);
  const svc = createServiceClient();
  if (!svc) return;
  try {
    const rows = await cardsOf(svc, liveId);
    if (rows.length) await sendAll(svc, rows, liveActivityPayload("update", { viewers, ended: false }));
  } catch (e) {
    console.error("live cards update", (e as Error).message);
  }
}

/** The live is over: every card says so, then leaves; the tokens are forgotten. */
export async function endLiveCards(liveId: string, viewers = 0) {
  lastUpdate.delete(liveId);
  const svc = createServiceClient();
  if (!svc) return;
  try {
    const rows = await cardsOf(svc, liveId);
    if (!rows.length) return;
    await sendAll(svc, rows, liveActivityPayload("end", { viewers, ended: true }));
    await svc.from("push_subscriptions").delete().in("id", rows.map((r) => r.id));
  } catch (e) {
    console.error("live cards end", (e as Error).message);
  }
}

/** What a follower's card shows, from the live's announcing post. Null when the live is already over. */
export async function liveCardFor(svc: Svc, postId: string, postText: string, host: { name: string; handle: string }): Promise<LiveCard | null> {
  const { data } = await svc.from("lives").select("id, status, started_at").eq("post_id", postId).maybeSingle();
  const l = data as { id: string; status: string; started_at: string } | null;
  if (!l || l.status !== "live") return null;
  return { liveId: l.id, postId, host: host.name.slice(0, 60), handle: host.handle, title: postText.slice(0, 120), started: Math.floor(Date.parse(l.started_at) / 1000) };
}
