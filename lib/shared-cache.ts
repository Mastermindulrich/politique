import { unstable_cache } from "next/cache";
import { after } from "next/server";

/** Time left, once a list is read, for the framework to store it. */
const STORE_MS = 1000;

/**
 * unstable_cache whose background renewals always finish. An answer past its age is served at
 * once and renewed behind the page, but the server is put to sleep as soon as the page is sent.
 * Next asks for more time only for the renewals begun before the page starts streaming: one begun
 * by a part that arrives later (the side column, a card) was frozen half way, woke up minutes
 * later as "The operation was aborted due to timeout", and the old list stayed on (about 80 times
 * a day in December 2026). Here each read itself asks the host to stay awake until it is stored,
 * what a stale-while-revalidate cache has to do on servers that sleep between requests.
 *
 * Use it for every read shared by several people. tests/shared-cache.test.mts guards it.
 */
export function sharedCache<A extends unknown[], R>(
  read: (...args: A) => Promise<R>,
  key: string[],
  options: { revalidate: number; tags?: string[] },
): (...args: A) => Promise<R> {
  return unstable_cache((...args: A) => stayAwake(read(...args)), key, options);
}

function stayAwake<R>(reading: Promise<R>): Promise<R> {
  const stored = reading.then(
    () => new Promise<void>((done) => setTimeout(done, STORE_MS)),
    () => undefined, // the reader reports it
  );
  try {
    after(stored);
  } catch {
    // No request to keep alive (a build, a script): nothing puts the process to sleep there.
  }
  return reading;
}
