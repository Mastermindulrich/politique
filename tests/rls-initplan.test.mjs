// Checks for 0035_rls_initplan.sql: every row check reads "who is asking" once per query
// ((select auth.uid()), Supabase's documented RLS pattern), and the 14 rewritten policies
// keep EXACTLY the same logic as before.
//
// Run: node tests/rls-initplan.test.mjs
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
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
  create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text);
  create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), auth.jwt() ->> 'sub')::uuid $$;
  create or replace function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  create or replace function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
  create publication supabase_realtime;
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create role authenticator nologin;
`);

const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const target = "0035_rls_initplan.sql";
for (const f of files.filter((f) => f < target)) await db.exec(readFileSync(new URL(f, dir), "utf8"));

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT: " + m); passed++; };
const policies = async () => (await sql(`select tablename || '.' || policyname as k, coalesce(qual, '') as q, coalesce(with_check, '') as w
  from pg_policies where schemaname = 'politique' order by 1`)).rows;
// Postgres prints a wrapped call as "( SELECT auth.uid() AS uid)": undo that to compare logic.
const unwrap = (s) => s.replace(/\( SELECT auth\.uid\(\) AS uid\)/g, "auth.uid()")
  .replace(/\( SELECT (politique\.)?is_moderator\(\) AS is_moderator\)/g, "is_moderator()")
  .replace(/politique\./g, "")
  .replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");
const bare = (s) => /auth\.uid\(\)/.test(s.replace(/\( SELECT auth\.uid\(\) AS uid\)/g, ""));

const before = await policies();
await db.exec(readFileSync(new URL(target, dir), "utf8"));
await db.exec(readFileSync(new URL(target, dir), "utf8")); // safe to run twice
const after = await policies();

// 1. Same set of policies, same logic once the wrappers are taken off.
assert(before.length === after.length, "same number of policies");
for (let i = 0; i < before.length; i++) {
  assert(before[i].k === after[i].k, "same policy " + before[i].k);
  assert(unwrap(before[i].q) === unwrap(after[i].q), "same USING for " + before[i].k + "\n  " + unwrap(before[i].q) + "\n  " + unwrap(after[i].q));
  assert(unwrap(before[i].w) === unwrap(after[i].w), "same WITH CHECK for " + before[i].k);
}

// 2. The linter's rule: no policy in the schema calls auth.uid() per row any more.
// profiles_read is the one exception (see the migration: wrapping it makes profile edits loop).
const left = after.filter((p) => p.k !== "profiles.profiles_read" && (bare(p.q) || bare(p.w))).map((p) => p.k);
assert(left.length === 0, "policies still calling auth.uid() per row: " + left.join(", "));

// 3. Later migrations run after this one too.
for (const f of files.filter((f) => f > target)) await db.exec(readFileSync(new URL(f, dir), "utf8"));

// 4. No policy loops: read, insert, update and delete every table as a member, the way
// PostgREST would. "infinite recursion detected in policy" is raised while the query is
// planned, so "where false" is enough and changes nothing.
const tables = (await sql(`select c.relname, (select a.attname from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped order by a.attnum limit 1) as col
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'politique' and c.relkind = 'r' and c.relrowsecurity`)).rows;
const sweep = async () => {
  const loops = [];
  await db.exec(`set role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', false)`);
  for (const { relname: t, col } of tables) {
    for (const q of [`select 1 from politique.${t} where false`, `insert into politique.${t} select * from politique.${t} where false`,
      `update politique.${t} set ${col} = ${col} where false`, `delete from politique.${t} where false`]) {
      try { await db.exec(q); } catch (e) { if (/infinite recursion/i.test(e.message)) loops.push(q); }
    }
  }
  await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`);
  return loops;
};
const loops = await sweep();
assert(loops.length === 0, "policies that loop:\n  " + loops.join("\n  "));
assert(tables.length > 40, "the sweep covered the schema (" + tables.length + " tables)");

// 5. Behaviour spot-checks, the way PostgREST asks.
await db.exec(readFileSync(new URL("../supabase/seed/ci_geo.sql", import.meta.url), "utf8"));
await db.exec(`set search_path = politique, public;
  grant usage on schema auth, storage to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;`);
const as = async (uid, fn) => {
  await db.exec(`set role authenticated; select set_config('request.jwt.claims', '${JSON.stringify({ sub: uid ?? "", role: "authenticated" })}', false)`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`); }
};
const join = async (email, handle) => {
  const id = (await sql(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", handle, display_name: handle }])).rows[0].id;
  await as(id, () => sql(`select politique.join_politique()`));
  return id;
};
const a = await join("a@x.ci", "awa_t");
const b = await join("b@x.ci", "bakary_k");
await sql(`update politique.profiles set deleted_at = now() where id = $1`, [b]);
const seen = async (who, id) => (await as(who, () => sql(`select 1 from politique.profiles where id = $1`, [id]))).rows.length;
assert((await seen(a, a)) === 1, "a member sees their own profile");
assert((await seen(a, b)) === 0, "a deleted profile stays hidden from others");
assert((await seen(b, b)) === 1, "a deleted account still sees itself");

// No climbing: a member cannot make themself admin or verified.
let refused = false;
try { await as(a, () => sql(`update politique.profiles set is_admin = true where id = $1`, [a])); } catch { refused = true; }
const adm = (await sql(`select is_admin from politique.profiles where id = $1`, [a])).rows[0].is_admin;
assert(refused || adm === false, "is_admin cannot be raised by the member");
await as(a, () => sql(`update politique.profiles set display_name = 'Awa T.' where id = $1`, [a]));
assert((await sql(`select display_name from politique.profiles where id = $1`, [a])).rows[0].display_name === "Awa T.", "own name still editable");

// Muted words: only one's own.
await as(a, () => sql(`insert into politique.muted_words (user_id, word) values ($1, 'test')`, [a]));
refused = false;
try { await as(a, () => sql(`insert into politique.muted_words (user_id, word) values ($1, 'x')`, [b])); } catch { refused = true; }
assert(refused, "cannot add a muted word for someone else");
assert((await as(b, () => sql(`select 1 from politique.muted_words`))).rows.length === 0, "cannot read someone else's muted words");

console.log(`rls-initplan: ${passed} checks passed`);
