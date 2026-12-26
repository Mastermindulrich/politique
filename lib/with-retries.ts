/**
 * Runs a read again when it fails, waiting longer each time: a database that is slow for a few
 * seconds (a deploy, a cold cache) has usually recovered by the second try.
 */
export async function withRetries<T>(read: () => Promise<T>, waits: number[] = [1500, 5000]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await read();
    } catch (e) {
      if (i >= waits.length) throw e;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}
