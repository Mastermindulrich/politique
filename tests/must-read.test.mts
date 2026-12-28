import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { must, orNull, ReadError } from "../lib/must-read.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("a failed read is an error, never an empty answer", () => {
  assert.throws(() => must({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }, "alerts"), (e) => e instanceof ReadError && /^alerts: /.test(e.message));
  assert.throws(() => must({ data: null, error: { message: "fetch failed" } }, "x"), ReadError);
  const ok = { data: [], error: null };
  assert.equal(must(ok, "x"), ok);
});

test("a malformed id or a table that is not there yet does mean nothing", () => {
  for (const code of ["22P02", "42P01", "42883", "PGRST202", "PGRST205"]) assert.equal(must({ data: null, error: { code, message: "" } }, "x").data, null);
});

test("a part that may fail alone answers null, which is not an empty list", async () => {
  const log = console.error;
  console.error = () => undefined;
  assert.equal(await orNull(Promise.reject(new ReadError("alerts", "timeout"))), null);
  console.error = log;
  assert.deepEqual(await orNull(Promise.resolve([])), []);
});

// "404" or "nothing here" drawn from a failed read: every page that can say either goes through must().
test("the pages that can say 'nothing here' or 404 read through must()", () => {
  const pages = ["elus", "elus/[id]", "notifications", "demarches/rappels", "idees", "barometre", "listes", "listes/[id]", "interpellations/[id]", "u/[handle]/archives/[term]", "ma-commune", "explorer", "notes", "parametres", "demarches/emplois/mon-espace"];
  for (const p of pages) assert.match(read(`app/(app)/${p}/page.tsx`), /\bmust\(/, p);
  for (const f of ["everyday", "lives", "people", "posts"]) assert.match(read(`lib/data/${f}.ts`), /\bmust\(/, f);
});

test("the shared readers never drop an error: no bare `const { data } = await supabase` for a list", () => {
  for (const f of ["everyday", "lives"]) assert.doesNotMatch(read(`lib/data/${f}.ts`), /const \{ data(: \w+)? \} = await supabase/, f);
});

// Android erases the account's token and widgets on 401, and throws a reply away on 401 or 403.
test("the phones are told 503, not 'signed out', when the database did not answer", () => {
  for (const r of readdirSync(new URL("../app/api/app/", import.meta.url))) {
    let src = "";
    try { src = read(`app/api/app/${r}/route.ts`); } catch { continue; }
    if (!/from\("profiles"\)[^;]*maybeSingle/.test(src) || !/signed_out/.test(src)) continue;
    assert.match(src, /if \((error|unknown|meError)\b[^)]*\) return (no\("unavailable", 503\)|NextResponse\.json\(\{ error: "unavailable" \}, \{ status: 503 \}\))/, r);
  }
  const canSend = read("lib/app-messages.ts").split("export async function canSend")[1];
  assert.ok(canSend.indexOf("status: 503") < canSend.indexOf("status: 401"), "canSend: not known comes before signed out");
});
