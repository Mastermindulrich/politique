// Checks for 0021_app_versions.sql: app builds are counted for the owner only, and the
// minimum build is a site setting only the owner can change.
//
// Run: node tests/app-versions.test.mjs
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

await sql(`insert into owner_claims values ('ulrich@x.ci')`);
const owner = await join("ulrich@x.ci", { handle: "ulrich", display_name: "Ulrich" });
const amie = await join("amie@x.ci", { handle: "akissi", display_name: "Akissi Kouamé" });
const adm = await join("adm@x.ci", { handle: "awa_adm", display_name: "Awa Admin" });
await sql(`update profiles set is_admin = true where id = $1`, [adm]);

// Members never touch the table: only the server (service role) writes it.
await as(amie, () => fails(() => sql(`insert into app_installs (install_id, platform, build) values ('abcdefgh-1', 'ios', 44)`), "a member writing app_installs"));
await as(amie, () => fails(() => sql(`select * from app_installs`), "a member reading app_installs"));
await sql(`insert into app_installs (install_id, user_id, platform, version, build) values
  ('install-a-1', $1, 'ios', '1.0', 44), ('install-b-1', $1, 'ios', '1.0', 44), ('install-c-1', $2, 'ios', '1.0', 31),
  ('install-d-1', null, 'android', '1.0', 44)`, [amie, owner]);
await sql(`insert into app_installs (install_id, platform, version, build, last_seen) values ('install-old', 'ios', '1.0', 28, now() - interval '60 days')`);
await fails(() => sql(`insert into app_installs (install_id, platform, build) values ('install-e-1', 'windows', 1)`), "unknown platform");

const rows = await as(owner, async () => (await sql(`select * from owner_app_builds(30)`)).rows);
const ios44 = rows.find((r) => r.platform === "ios" && r.build === 44);
assert(rows.length === 3, "three platform/build pairs in 30 days (the 60-day-old install is left out): " + JSON.stringify(rows));
assert(Number(ios44.installs) === 2 && Number(ios44.members) === 1, "two phones, one member on iOS 44");
assert(!Object.keys(ios44).includes("user_id"), "no member id comes out");
await as(adm, () => fails(() => sql(`select * from owner_app_builds(30)`), "an admin reading app builds"));
await as(amie, () => fails(() => sql(`select * from owner_app_builds(30)`), "a member reading app builds"));

// The minimum build: owner only, checked shape.
const v = { ios_min: 44, android_min: 0, ios_url: "itms-beta://beta.itunes.apple.com/v1/app/6842193181", android_url: "https://play.google.com/store/apps/details?id=com.politiqueci.app" };
await as(owner, () => sql(`select owner_set_setting('app_update', $1::jsonb)`, [JSON.stringify(v)]));
assert((await one(`select value from site_settings where key = 'app_update'`)).value.ios_min === 44, "owner saved the minimum build");
await as(owner, () => fails(() => sql(`select owner_set_setting('app_update', '{"ios_min":"44"}'::jsonb)`), "a minimum that is not a number"));
await as(owner, () => fails(() => sql(`select owner_set_setting('app_update', 'true'::jsonb)`), "a minimum that is not an object"));
await as(adm, () => fails(() => sql(`select owner_set_setting('app_update', $1::jsonb)`, [JSON.stringify(v)]), "an admin changing the minimum"));
await as(owner, () => sql(`select owner_set_setting('maintenance', 'false'::jsonb)`));
await as(owner, () => sql(`select owner_set_setting('announcement', '{"fr":"x","en":"","tone":"info"}'::jsonb)`));
assert((await one(`select count(*)::int n from site_settings where key in ('maintenance','announcement')`)).n === 2, "the older settings still save");

console.log(`app-versions OK: ${passed} checks passed`);
await db.close();
