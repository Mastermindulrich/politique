import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { guardBody } from "../lib/cut-body.ts";
import { cutPage, STILL, TIMES } from "../lib/cut-page.ts";

// A screen's answer cut half way by the network must never reach the page as an error once there is
// a screen to keep (vercel/next.js #97337: "Connection closed", the whole app replaced by "Oups").
const bytes = (s: string) => new TextEncoder().encode(s);
function answer(parts: string[], cut: boolean, name = "TypeError") {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(c) {
      if (i < parts.length) return c.enqueue(bytes(parts[i++]));
      if (!cut) return c.close();
      const e = new Error("network error");
      e.name = name;
      c.error(e);
    },
  });
}
const soon = () => new Promise((r) => setTimeout(r, 30));

test("a whole answer passes unchanged and says it is whole", async () => {
  let whole = 0;
  const body = guardBody(answer(["1:I[1]\n", '0:{"b":"1"}\n', "2:x\n"], false), () => assert.fail("not cut"), () => void whole++);
  assert.equal(await new Response(body).text(), '1:I[1]\n0:{"b":"1"}\n2:x\n');
  assert.equal(whole, 1);
});

test("cut before there is a screen: the router is told, and opens the address the plain way", async () => {
  const body = guardBody(answer(["1:I[1]\n10:"], true), () => assert.fail("nothing to keep"));
  await assert.rejects(new Response(body).text());
});

test("cut after that: held, told once, and the error comes only when every try has failed", async () => {
  let cuts = 0;
  let fail = () => {};
  // The row that starts the screen is split between two pieces, and follows a row of text,
  // which ends without a new line: the answers that carry the whole app are built so.
  const body = guardBody(answer(["2:T4,();0", ':{"b":"1"}\n'], true), (f) => {
    cuts++;
    fail = f;
  });
  const reader = body.getReader();
  await reader.read();
  await reader.read();
  // Two reads waiting: the stream pulls twice, which once counted one cut as several tries.
  const seen: string[] = [];
  const waiting = [reader.read(), reader.read()].map((r) => r.then(() => seen.push("read"), () => seen.push("error")));
  await soon();
  assert.equal(cuts, 1);
  assert.deepEqual(seen, []);
  fail();
  await Promise.all(waiting);
  assert.deepEqual(seen, ["error", "error"]);
});

test("a request called off on purpose is not a cut", async () => {
  const body = guardBody(answer(['0:{"b":"1"}\n'], true, "AbortError"), () => assert.fail("not a cut"));
  await assert.rejects(new Response(body).text());
});

test("every screen the router asks for goes through the guard", () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  assert.match(read("lib/nav-settle.ts"), /guardAnswer\(key, r\)/);
  assert.match(read("app/components/shell/keep-screens-fresh.tsx"), /mendCutScreens\(router\)/);
  // The last resort draws in the app's own look and comes back by itself.
  assert.match(read("app/global-error.tsx"), /fontClasses/);
  assert.match(read("app/global-error.tsx"), /location\.reload\(\)/);
});

/** The page's first script, with a clock of its own: how many times would it open the page again? */
function firstPage(over: { state?: string; online?: boolean; typed?: string; alive?: boolean; arriving?: boolean; opened?: number }) {
  let now = 1e12;
  let tick = () => {};
  let reloads = 0;
  let divs = 10;
  const kept: Record<string, string> = over.opened ? { "pq-cut-page": `${over.opened}/${now}` } : {};
  const button = over.alive ? { __reactFiber$x: 1 } : {};
  const main = { querySelectorAll: () => [button] };
  const document = {
    readyState: over.state ?? "loading",
    visibilityState: "visible",
    activeElement: { value: over.typed ?? "" },
    scripts: { length: 4 },
    querySelector: () => main,
    querySelectorAll: () => [],
    getElementsByTagName: () => ({ length: over.arriving ? divs++ : divs }),
  };
  vm.runInNewContext(cutPage, {
    document,
    navigator: { onLine: over.online ?? true },
    sessionStorage: { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v) },
    location: { reload: () => void reloads++ },
    Date: { now: () => now },
    setInterval: (run: () => void) => ((tick = run), 1),
    clearInterval: () => (tick = () => {}),
  });
  for (let s = 0; s < STILL / 1000 + 4; s++) {
    now += 1000;
    tick();
  }
  return reloads;
}

test("a first page that stopped half way is opened again, and only then", () => {
  assert.equal(firstPage({}), 1);
  assert.equal(firstPage({ state: "complete" }), 0, "arrived whole");
  assert.equal(firstPage({ arriving: true }), 0, "slow, still coming");
  assert.equal(firstPage({ alive: true }), 0, "usable: nothing may move");
  assert.equal(firstPage({ online: false }), 0, "no network: waits");
  assert.equal(firstPage({ typed: "bonjour" }), 0, "words being typed");
  assert.equal(firstPage({ opened: TIMES }), 0, "never round and round");
});
