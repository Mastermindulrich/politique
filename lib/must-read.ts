/**
 * "Nothing here" and "could not be read" are two different answers, and a page must never say the
 * first when it means the second. A database that is slow for a few seconds (a deploy, a cold
 * cache) used to give "no alert for your commune", "the pharmacy list is not published yet", an
 * empty list of notifications, and "404, this page no longer exists" for an official or a job.
 *
 * The rule, for every read a page is about: must(await supabase.from(...), "what"). When the read
 * failed it throws, and the page shows its error screen ("Réessayer", which also retries by
 * itself when the network is back). A part of a page that can fail alone uses orNull() and shows
 * <LoadFailed>. tests/must-read.test.mts guards the pages.
 */
export class ReadError extends Error {
  constructor(what: string, message: string) {
    super(`${what}: ${message}`);
    this.name = "ReadError";
  }
}

/**
 * Codes that do mean "nothing": an address whose id is malformed (22P02), and a table or function
 * whose migration is not applied yet (42P01, 42883, PGRST202, PGRST205).
 */
const NOTHING = new Set(["22P02", "42P01", "42883", "PGRST202", "PGRST205"]);

type Failure = { code?: string; message?: string } | null;

/** The answer itself when the read worked, else an error for the page's error screen. */
export function must<R extends object>(res: R, what: string): R {
  const e = (res as { error?: Failure }).error;
  if (e && !NOTHING.has(e.code ?? "")) throw new ReadError(what, e.message || e.code || "read failed");
  return res;
}

/** For a part of a page that may fail alone: null means "could not be read", never "empty". */
export async function orNull<T>(read: PromiseLike<T>): Promise<T | null> {
  try {
    return await read;
  } catch (e) {
    console.error("[read]", (e as Error)?.message ?? e);
    return null;
  }
}
