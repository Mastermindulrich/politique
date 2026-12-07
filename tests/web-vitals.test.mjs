// Checks for 0024_web_vitals.sql: phone speed measures, readable only as a summary by the owner
// and admins. Run: node tests/web-vitals.test.mjs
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
await db.exec(readFileSync(new URL("0024_web_vitals.sql", dir), "utf8")); // safe to run twice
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
const join = async (email, handle) => {
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", handle, display_name: handle, vote_region_id: "1", vote_department_id: "1" }])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};
const post = async (uid, text, extra = {}) =>
  (await as(uid, () => one(`insert into posts (author_id, kind, text, parent_id, reply_policy) values ($1, case when $3::uuid is null then 'post' else 'reply' end::post_kind, $2, $3, coalesce($4, 'everyone')) returning id`, [uid, text, extra.parent ?? null, extra.policy ?? null]))).id;



const member = await join("m@x.ci", "membre");
const boss = await join("o@x.ci", "proprio");
await sql(`update profiles set is_owner = true where id = $1`, [boss]);
for (let i = 0; i < 8; i++) await sql(`insert into web_vitals (route, metric, value, rating, device) values ('/accueil', 'LCP', $1, $2, 'mobile')`, [1000 + i * 300, i < 5 ? "good" : "poor"]);
await sql(`insert into web_vitals (route, metric, value, device) values ('/rare', 'LCP', 100, 'app')`);
await fails(() => as(member, () => sql(`select * from web_vitals`)), "members read raw measures");
await fails(() => as(member, () => sql(`insert into web_vitals (route, metric, value, device) values ('/x', 'LCP', 1, 'app')`)), "members write measures directly");
assert((await as(member, () => sql(`select * from web_vitals_summary(7)`))).rows.length === 0, "a member gets an empty summary");
const s = (await as(boss, () => sql(`select * from web_vitals_summary(7)`))).rows;
assert(s.length === 1 && s[0].route === "/accueil", "the owner sees pages with at least 3 measures");
assert(Math.abs(s[0].p75 - 2575) < 1, `p75 is right (${s[0].p75})`);
assert(Math.abs(s[0].good_share - 5 / 8) < 0.001, "share of good measures");
await fails(() => sql(`insert into web_vitals (route, metric, value, device) values ('/x', 'XYZ', 1, 'app')`), "unknown metric");
await sql(`insert into web_vitals (route, metric, value, device, created_at) values ('/old', 'LCP', 1, 'app', now() - interval '40 days')`);
await sql(`select purge_web_vitals()`);
assert((await one(`select count(*)::int c from web_vitals where route = '/old'`)).c === 0, "measures older than 30 days are purged");
console.log(`web-vitals OK: ${passed} checks passed`);
