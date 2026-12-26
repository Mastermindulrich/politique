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
  // Told, or gone from the phone: nothing more to say to these. A failed push is tried again later.
  const done: string[] = [];
  const gone: string[] = [];
  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    const res = await Promise.all(batch.map((r) => sendLiveActivity(r.endpoint, payload)));
    res.forEach((x, k) => {
      if (x === "gone") gone.push(batch[k].id);
      if (x !== "error") done.push(batch[k].id);
    });
  }
  if (gone.length) await svc.from("push_subscriptions").delete().in("id", gone);
  return done;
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

/**
 * The live is over: every card says so, then leaves, and "X est en direct" stops counting as unread
 * (there is nothing left to watch). A card that could not be told keeps its token: the next opening
 * of the app or the daily sweep tells it again (closeOverCards).
 */
export async function endLiveCards(liveId: string, viewers = 0) {
  lastUpdate.delete(liveId);
  const svc = createServiceClient();
  if (!svc) return;
  try {
    const { data: live } = await svc.from("lives").select("post_id").eq("id", liveId).maybeSingle();
    const postId = (live as { post_id: string | null } | null)?.post_id;
    if (postId) await svc.from("notifications").update({ read_at: new Date().toISOString() }).eq("type", "live").eq("post_id", postId).is("read_at", null);
    await close(svc, await cardsOf(svc, liveId), viewers);
  } catch (e) {
    console.error("live cards end", (e as Error).message);
  }
}

async function close(svc: Svc, rows: { id: string; endpoint: string }[], viewers = 0) {
  if (!rows.length) return;
  const done = await sendAll(svc, rows, liveActivityPayload("end", { viewers, ended: true }));
  if (done.length) await svc.from("push_subscriptions").delete().in("id", done);
}

/**
 * Closes the cards whose live is over: one member's (when their app opens), or everyone's (daily).
 *
 * A card can only be closed with its own token, and the iPhone sends that token after the card
 * appears, sometimes much later (phone asleep, no network). A short live is then over before the
 * token exists, so the goodbye had nobody to go to and the red dot stayed in the Dynamic Island
 * (2026-12-26: a 15-second live, the token came 80 seconds after its end).
 */
export async function closeOverCards(userId?: string) {
  const svc = createServiceClient();
  if (!svc) return 0;
  const { data } = await readAll<{ id: string; endpoint: string }>(
    (from, to) => {
      const q = svc.from("push_subscriptions").select("id, endpoint").like("endpoint", `${LA_LIVE}%`);
      return (userId ? q.eq("user_id", userId) : q).order("id").range(from, to);
    },
    { max: 20_000 },
  );
  const liveOf = (r: { endpoint: string }) => r.endpoint.slice(LA_LIVE.length).split("/")[0];
  const ids = Array.from(new Set(data.map(liveOf))).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!ids.length) return 0;
  const { data: on, error } = await svc.from("lives").select("id").in("id", ids).eq("status", "live");
  if (error) return 0; // not known: never close the card of a live that goes on
  const live = new Set(((on ?? []) as { id: string }[]).map((l) => l.id));
  const over = data.filter((r) => !live.has(liveOf(r)));
  await close(svc, over);
  return over.length;
}

/** What a follower's card shows, from the live's announcing post. Null when the live is already over. */
export async function liveCardFor(svc: Svc, postId: string, postText: string, host: { name: string; handle: string }): Promise<LiveCard | null> {
  const { data } = await svc.from("lives").select("id, status, started_at").eq("post_id", postId).maybeSingle();
  const l = data as { id: string; status: string; started_at: string } | null;
  if (!l || l.status !== "live") return null;
  return { liveId: l.id, postId, host: host.name.slice(0, 60), handle: host.handle, title: postText.slice(0, 120), started: Math.floor(Date.parse(l.started_at) / 1000) };
}
