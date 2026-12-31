// A shared list renewed behind a page must finish: the host is asked to stay awake until the
// new list is stored (lib/shared-cache.ts). Run with the alias loader, see tests/alias-loader.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";

const require = createRequire(import.meta.url);
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= require("node:async_hooks").AsyncLocalStorage;
const { sharedCache } = await import("../lib/shared-cache.ts");
const { workAsyncStorage } = require("next/dist/server/app-render/work-async-storage.external.js");

/** Next's cache and the host, standing in: one old entry, and what the host is asked to wait for. */
function page(stale: string) {
  const kept: Promise<unknown>[] = [];
  const stored: unknown[] = [];
  const store = {
    route: "/elus",
    afterContext: { after: (p: Promise<unknown>) => void kept.push(p) },
    incrementalCache: {
      generateSimpleCacheKey: async (k: string) => k,
      get: async () => ({ isStale: true, value: { kind: "FETCH", data: { body: JSON.stringify(stale) } } }),
      set: async (_k: string, v: { data: { body: string } }) => void stored.push(JSON.parse(v.data.body)),
    },
  };
  return { kept, stored, run: <T,>(f: () => Promise<T>) => workAsyncStorage.run(store, f) as Promise<T> };
}

test("the old list is served at once, and the host waits until the new one is stored", async () => {
  const read = sharedCache(async () => { await wait(60); return "new"; }, ["t"], { revalidate: 60 });
  const p = page("old");
  assert.equal(await p.run(() => read()), "old");
  assert.equal(p.kept.length, 1, "the host was not told about the renewal");
  assert.deepEqual(p.stored, []);
  await p.kept[0];
  assert.deepEqual(p.stored, ["new"]);
});

test("a renewal that fails keeps the old list and does not hold the host", async () => {
  const logged = console.error;
  console.error = () => undefined;
  try {
    const read = sharedCache(async (): Promise<string> => { throw new Error("down"); }, ["t2"], { revalidate: 60 });
    const p = page("old");
    assert.equal(await p.run(() => read()), "old");
    const t = Date.now();
    await p.kept[0];
    assert.ok(Date.now() - t < 200);
    assert.deepEqual(p.stored, []);
  } finally {
    console.error = logged;
  }
});

test("every read shared by several people goes through sharedCache", () => {
  // A translation is read inside the member's own request, which waits for it.
  const allowed = new Set(["lib/shared-cache.ts", "lib/translate-actions.ts"]);
  const root = new URL("../", import.meta.url);
  for (const dir of ["lib", "app"]) {
    for (const f of readdirSync(new URL(dir, root), { recursive: true }) as string[]) {
      const path = `${dir}/${f}`;
      if (!/\.tsx?$/.test(f) || allowed.has(path)) continue;
      assert.ok(!/\bunstable_cache\(/.test(readFileSync(new URL(path, root), "utf8")), `${path}: use sharedCache`);
    }
  }
});
