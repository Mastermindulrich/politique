// The weekly source check only reports a source after it failed several tries (lib/source-fetch.ts).
// Run: node --experimental-strip-types --import ./tests/alias-loader.mjs tests/source-fetch.test.mts
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
const { fetchSource, isPassingStatus, backoffDelay, retryAfterMs } = await import("../lib/source-fetch.ts");

let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };
const eq = (a: unknown, b: unknown, m: string) => ok(a === b, `${m}: ${String(a)} !== ${String(b)}`);

// Pure parts.
ok(isPassingStatus(503) && isPassingStatus(429) && isPassingStatus(408), "5xx/429/408 are worth another try");
ok(!isPassingStatus(404) && !isPassingStatus(410) && !isPassingStatus(403) && !isPassingStatus(200), "404/410/403/200 are final");
eq(backoffDelay(1, 2000, () => 0), 2000, "first pause");
eq(backoffDelay(3, 2000, () => 0), 8000, "pause doubles");
eq(backoffDelay(2, 2000, () => 1), 5000, "jitter adds at most 25 %");
eq(backoffDelay(10, 2000, () => 0), 30000, "pause capped at 30 s");
eq(retryAfterMs("3"), 3000, "Retry-After seconds");
eq(retryAfterMs("600"), 30000, "Retry-After capped");
eq(retryAfterMs(null), null, "no Retry-After");
eq(retryAfterMs("nonsense"), null, "bad Retry-After");

// A small server: /flaky fails twice then answers, /slow hangs on the first hit, /gone is 404,
// /down always 503, /busy is 429 with Retry-After.
const hits: Record<string, number> = {};
const server = createServer((req, res) => {
  const p = req.url!; hits[p] = (hits[p] ?? 0) + 1;
  if (p === "/flaky") { if (hits[p] < 3) { res.statusCode = 503; return res.end("busy"); } return res.end("<table>ok</table>"); }
  if (p === "/slow") { if (hits[p] === 1) return; return res.end("late but fine"); }
  if (p === "/gone") { res.statusCode = 404; return res.end("no"); }
  if (p === "/down") { res.statusCode = 503; return res.end("down"); }
  if (p === "/busy") { res.statusCode = 429; res.setHeader("retry-after", "7"); return res.end("slow down"); }
  res.end("ok");
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const pauses: number[] = [];
const sleep = async (ms: number) => { pauses.push(ms); };

const flaky = await fetchSource(base + "/flaky", { sleep });
ok(flaky.answered && flaky.response.ok, "flaky source answers on the third try");
eq(flaky.tries, 3, "three tries");
eq(flaky.answered && (await flaky.response.text()), "<table>ok</table>", "body of the good answer");
eq(pauses.length, 2, "two pauses before the good answer");
ok(pauses[1] > pauses[0], "pauses grow");

const slow = await fetchSource(base + "/slow", { sleep, timeoutMs: 300 });
ok(slow.answered && slow.response.ok, "a time-out is tried again");
eq(slow.tries, 2, "time-out then answer");

const gone = await fetchSource(base + "/gone", { sleep });
ok(gone.answered && gone.response.status === 404, "404 comes back at once");
eq(gone.tries, 1, "404 is not tried again");
eq(hits["/gone"], 1, "server hit once for 404");

const down = await fetchSource(base + "/down", { sleep, tries: 3 });
ok(!down.answered, "a source down on every try is reported");
eq(!down.answered && down.status, 503, "last status kept");
eq(down.tries, 3, "all tries used");

pauses.length = 0;
const busy = await fetchSource(base + "/busy", { sleep, tries: 2 });
ok(!busy.answered, "429 every time is reported");
eq(pauses[0], 7000, "Retry-After is followed");

const off = await fetchSource("http://127.0.0.1:1/", { sleep, tries: 2, timeoutMs: 2000 });
ok(!off.answered && off.tries === 2 && off.error.length > 0, "refused connection is tried again then reported");

server.close();
console.log(`source-fetch: ${passed} checks passed`);
