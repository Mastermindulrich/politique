// Fetches an outside source page the way uptime monitors confirm an outage before they alert:
// a failure that can be passing (time-out, dropped connection, 408/425/429/5xx) is tried again
// after a growing pause with jitter; an answer that is final (2xx, 3xx, other 4xx) comes back at once.
// Used by the weekly source check (scripts/check-service-sources.mts) so that one slow minute on a
// .ci site no longer opens a "Sources à revérifier" issue. Not for cron routes: they have a 60 s
// budget and already get several chances a day.

export type SourceFetchOptions = {
  /** How many tries in all (default 3). */
  tries?: number;
  /** Time-out of each try in ms (default 30 s). */
  timeoutMs?: number;
  /** First pause between tries in ms, doubled each time (default 2 s). */
  backoffMs?: number;
  method?: string;
  headers?: Record<string, string>;
  redirect?: RequestRedirect;
  /** For tests: replaces setTimeout-based waiting. */
  sleep?: (ms: number) => Promise<void>;
};

/** answered: the site gave a final answer (any 2xx/3xx/4xx other than 408/425/429), read response.status. */
export type SourceFetchResult =
  | { answered: true; response: Response; tries: number }
  | { answered: false; error: string; status?: number; tries: number };

/** Statuses worth another try: the site may answer normally a moment later. */
export function isPassingStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/** Pause before try n+1 (n from 1): backoff * 2^(n-1), plus up to 25 % jitter, capped at 30 s. */
export function backoffDelay(n: number, backoffMs: number, rand = Math.random) {
  const base = backoffMs * 2 ** (n - 1);
  return Math.min(30_000, Math.round(base + base * 0.25 * rand()));
}

/** Retry-After in seconds or as a date, capped at 30 s; null when absent or unreadable. */
export function retryAfterMs(value: string | null, now = Date.now()) {
  if (!value) return null;
  const secs = Number(value);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms >= 0 ? Math.min(30_000, ms) : null;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function fetchSource(url: string, opts: SourceFetchOptions = {}): Promise<SourceFetchResult> {
  const tries = Math.max(1, opts.tries ?? 3);
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const backoffMs = opts.backoffMs ?? 2_000;
  const sleep = opts.sleep ?? wait;
  let last: SourceFetchResult = { answered: false, error: "not tried", tries: 0 };
  for (let n = 1; n <= tries; n++) {
    let pause = backoffDelay(n, backoffMs);
    try {
      const response = await fetch(url, { method: opts.method ?? "GET", headers: opts.headers, redirect: opts.redirect ?? "follow", signal: AbortSignal.timeout(timeoutMs) });
      if (!isPassingStatus(response.status)) return { answered: true, response, tries: n };
      last = { answered: false, error: `HTTP ${response.status}`, status: response.status, tries: n };
      pause = retryAfterMs(response.headers.get("retry-after")) ?? pause;
      await response.body?.cancel().catch(() => {});
    } catch (e) {
      const err = e as Error;
      last = { answered: false, error: err.name === "TimeoutError" ? "timeout" : err.message || String(e), tries: n };
    }
    if (n < tries) await sleep(pause);
  }
  return last;
}
