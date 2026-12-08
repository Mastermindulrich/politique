// Checks for 0031_counts_on_account_delete.sql: when a member's account goes, their replies and
// quotes leave with it, and the posts they answered or quoted stop counting them.
//
// Run: node tests/post-counts.test.mjs
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFileSync, readdirSync } from "node:fs";

const db = new PGlite({ extensions: { citext, pg_trgm, unaccent } });
const sql = (s, p) => db.query(s, p);
const dir = new URL("../supabase/migrations/", import.meta.url);

await db.exec(`
  create schema auth; create schema storage;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, phone text, phone_confirmed_at timestamptz, raw_user_meta_data jsonb, last_sign_in_at timestamptz);
  create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create or replace function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  create or replace function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
  create publication supabase_realtime;
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
`);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, dir), "utf8"));
await db.exec(readFileSync(new URL("../supabase/seed/ci_geo.sql", import.meta.url), "utf8"));
await db.exec(`set search_path = politique, public;
  grant usage on schema auth, storage to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;`);

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT: " + m); passed++; };
const as = async (uid, fn) => {
  await db.exec(`set role authenticated; select set_config('app.uid', '${uid ?? ""}', false), set_config('request.jwt.claims', '{"role":"authenticated"}', false)`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('app.uid', '', false), set_config('request.jwt.claims', '', false)`); }
};
const fails = async (fn, m) => { let ok = false; try { await fn(); } catch { ok = true; } assert(ok, "should be refused: " + m); };
const one = async (s, p) => (await sql(s, p)).rows[0];
const join = async (email, meta) => {
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", vote_region_id: "1", vote_department_id: "1", ...meta }])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};

const aya = await join("aya@x.ci", { handle: "aya_k", display_name: "Aya Koné" });
const yao = await join("yao@x.ci", { handle: "yao_k", display_name: "Yao Kouadio" });
const awa = await join("awa@x.ci", { handle: "awa_t", display_name: "Awa Traoré" });
const post = async (who, text, extra = {}) =>
  (await as(who, () => one(`insert into posts (author_id, kind, text, parent_id, quoted_id, visibility, lang) values ($1, $2, $3, $4, $5, 'public', 'fr') returning id`,
    [who, extra.parent ? "reply" : extra.quoted ? "quote" : "post", text, extra.parent ?? null, extra.quoted ?? null]))).id;
const counts = (id) => one(`select reply_count, quote_count from posts where id = $1`, [id]);

const p = await post(aya, "Quelle priorité pour Cocody en 2027 ?");
await post(yao, "Les routes, d'abord.", { parent: p });
await post(awa, "L'eau potable.", { parent: p });
const withdrawn = await post(yao, "Je retire ceci.", { parent: p });
await post(yao, "Bonne question.", { quoted: p });
assert((await counts(p)).reply_count === 3 && (await counts(p)).quote_count === 1, "three replies and one quote counted: " + JSON.stringify(await counts(p)));

// A withdrawn reply comes off once, and not a second time when the account goes.
await as(yao, () => sql(`update posts set deleted_at = now() where id = $1`, [withdrawn]));
assert((await counts(p)).reply_count === 2, "a withdrawn reply comes off the count");

// Yao deletes his account: his reply, his withdrawn reply and his quote leave with it.
await sql(`delete from auth.users where id = $1`, [yao]);
await sql(`delete from profiles where id = $1`, [yao]);
const after = await counts(p);
assert(after.reply_count === 1, "only Awa's reply is still counted, got " + after.reply_count);
assert(after.quote_count === 0, "the quote is no longer counted, got " + after.quote_count);
assert(Number((await one(`select count(*) n from posts where parent_id = $1`, [p])).n) === 1, "one reply left to read");

// The parent going with its author's account takes its replies along without an error.
await sql(`delete from profiles where id = $1`, [aya]);
assert(Number((await one(`select count(*) n from posts`)).n) === 0, "every post of the two accounts is gone");

// Members can't call the trigger function.
await as(awa, () => fails(() => sql(`select trg_posts_removed()`), "a member calling the trigger function"));

console.log(`post counts: ${passed} checks passed`);
await db.close();
