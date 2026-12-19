// Supabase's API (PostgREST) returns at most 1,000 rows per request, silently, whatever .limit()
// asks. The sitemap asked for 2,000 job offers and got 1,000 (600 open offers never reached Google),
// and the "already open on another board" check read 1,000 of ~1,100 rows. A list that must be
// whole goes through readAll (lib/supabase/read-all.ts), which pages with .range().
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(ts|tsx|mts)$/.test(name)) yield p;
  }
}

test("no query asks PostgREST for more than 1,000 rows with .limit()", () => {
  const bad = [];
  for (const dir of ["app", "lib"]) {
    for (const file of sources(join(ROOT, dir))) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/\.limit\(\s*([\d_]+)\s*\)/g)) {
        const n = Number(m[1].replace(/_/g, ""));
        if (n > 1000) bad.push(`${file.slice(ROOT.length)}: .limit(${m[1]})`);
      }
    }
  }
  assert.deepEqual(bad, [], "use readAll() from lib/supabase/read-all.ts instead: one request stops at 1,000 rows");
});

test("the sitemap and the cross-board duplicate check read their lists whole", () => {
  for (const f of ["app/sitemap.ts", "lib/jobs-import.ts"]) {
    assert.match(readFileSync(join(ROOT, f), "utf8"), /readAll\(|readAll</, f + " must page with readAll");
  }
});

test("readAll pages until a short page and keeps the order", async () => {
  const { readAll } = await import("../lib/supabase/read-all.ts");
  const table = Array.from({ length: 2345 }, (_, i) => i);
  const calls = [];
  // A fake PostgREST that, like the real one, never answers more than 1,000 rows.
  const page = async (from, to) => { calls.push([from, to]); return { data: table.slice(from, Math.min(to + 1, from + 1000)), error: null }; };
  const all = await readAll(page);
  assert.equal(all.data.length, 2345);
  assert.deepEqual(all.data.slice(998, 1002), [998, 999, 1000, 1001]);
  assert.deepEqual(calls, [[0, 999], [1000, 1999], [2000, 2999]]);

  const capped = await readAll(page, { max: 1500 });
  assert.equal(capped.data.length, 1500);

  const small = await readAll(async (f, t) => ({ data: table.slice(0, 10).slice(f, t + 1), error: null }));
  assert.equal(small.data.length, 10);

  let n = 0;
  const failing = await readAll(async (f, t) => (n++ ? { data: null, error: { message: "boom" } } : { data: table.slice(f, t + 1), error: null }));
  assert.equal(failing.error?.message, "boom");
  assert.equal(failing.data.length, 1000);
});
