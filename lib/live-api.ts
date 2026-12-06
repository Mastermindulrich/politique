"use client";

import type { LiveOps } from "@/lib/live-ops";

/**
 * How the live room talks to the server: plain requests to /api/live, one per question.
 *
 * Each call answers with the server's result, or `null` when there was no answer (no network, a
 * slow one, the server busy). `null` always means "we do not know": callers keep what they have
 * and ask again, they never take it for "the live is over".
 */
const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";

async function ask(op: string, a: unknown[], ms: number, keepalive: boolean): Promise<unknown> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(`${BASE}/api/live`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, a }),
      credentials: "same-origin",
      cache: "no-store",
      keepalive,
      signal: stop.signal,
    });
    if (!res.ok) return null;
    return ((await res.json()) as { r: unknown }).r ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type Answer<K extends keyof LiveOps> = Awaited<ReturnType<LiveOps[K]>> | null;

/** `ms`: how long to wait for an answer. `keepalive`: the request outlives the page (a last "I am leaving"). */
function op<K extends keyof LiveOps>(name: K, ms = 15_000, keepalive = false) {
  return (...a: Parameters<LiveOps[K]>) => ask(name, a, ms, keepalive) as Promise<Answer<K>>;
}

export const liveApi = {
  prepareLive: op("prepareLive"),
  goLive: op("goLive", 25_000),
  republishLive: op("republishLive", 20_000),
  liveBeat: op("liveBeat", 10_000),
  endLive: op("endLive", 15_000, true),
  staffEndLive: op("staffEndLive"),
  syncLive: op("syncLive", 20_000),
  answerLive: op("answerLive", 15_000),
  watchBeat: op("watchBeat", 10_000),
  stageBeat: op("stageBeat", 10_000),
  catchUp: op("catchUp", 12_000),
  sendLiveComment: op("sendLiveComment", 12_000),
  removeLiveComment: op("removeLiveComment"),
  requestStage: op("requestStage"),
  stageRequests: op("stageRequests", 10_000),
  liveQueue: op("liveQueue", 10_000),
  inviteToStage: op("inviteToStage"),
  joinStage: op("joinStage", 20_000),
  leaveStage: op("leaveStage", 15_000, true),
};
