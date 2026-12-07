// Checks for 0018_command_center.sql: every migration is applied to an in-process Postgres
// (PGlite); the owner gets the counters and the live feed, nobody else does, and nothing about
// private messages or calls (contents, senders, pairs) ever comes out.
// Run: node tests/command-center.test.mjs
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
await db.exec(readFileSync(new URL("0018_command_center.sql", dir), "utf8")); // safe to run twice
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
const yao = await join("yao@x.ci", { handle: "yaok", display_name: "Yao Kouadio" });
const adm = await join("adm@x.ci", { handle: "awa_adm", display_name: "Awa Admin" });
await sql(`update profiles set is_admin = true where id = $1`, [adm]);

// Public activity, and a private conversation between Akissi and Yao.
const post = (await as(amie, () => one(`insert into posts (author_id, text) values ($1, 'Les routes de Cocody') returning id`, [amie]))).id;
await as(yao, () => sql(`insert into likes (user_id, post_id) values ($1, $2)`, [yao, post]));
await as(yao, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [yao, amie]));
const conv = (await sql(`insert into conversations (created_by, last_message_at) values ($1, now()) returning id`, [amie])).rows[0].id;
await sql(`insert into conversation_members (conversation_id, user_id) values ($1, $2), ($1, $3)`, [conv, amie, yao]);
await sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'SECRET-TEXTE'), ($1, $3, 'reponse')`, [conv, amie, yao]);
await sql(`insert into call_stats (id, video, answered_at, ended_at, duration_s, outcome) values (gen_random_uuid(), true, now(), now(), 125, 'answered'), (gen_random_uuid(), false, null, now(), null, 'missed')`);

// Activity pings.
for (const [u, p] of [[amie, "ios"], [yao, "web"], [owner, "android"]]) await as(u, () => sql(`select touch_activity($1)`, [p]));
await as(amie, () => sql(`select touch_activity('ios')`)); // twice the same day: still one row
assert((await one(`select count(*)::int n from activity_days`)).n === 3, "one activity row per member per day");
await as(null, () => sql(`select touch_activity('web')`)); // signed out: nothing
assert((await one(`select count(*)::int n from activity_days`)).n === 3, "signed-out pings are ignored");
await as(yao, () => sql(`select touch_activity('<script>')`));
assert((await one(`select platform from activity_days where user_id = $1`, [yao])).platform === "web", "unknown platform falls back to web");

// The owner sees every counter.
const d = (await as(owner, () => one(`select owner_dashboard() d`))).d;
assert(d.people.members === 4 && d.people.dau === 3 && d.people.online === 3 && d.people.app_today === 2, "people counters " + JSON.stringify(d.people));
assert(d.content.posts === 1 && d.content.likes === 1 && d.content.follows === 1, "content counters");
assert(d.messages.total === 2 && d.messages.senders_24h === 2 && d.messages.active_conv_24h === 1, "message totals");
assert(d.calls.last_7d === 2 && d.calls.video_7d === 1 && d.calls.answered_7d === 1 && d.calls.missed_7d === 1 && Number(d.calls.avg_s_7d) === 125, "call totals " + JSON.stringify(d.calls));
assert(Array.isArray(d.series) && d.series.length === 14 && d.series.at(-1).messages === 2, "14-day series");
const blob = JSON.stringify(d);
assert(!blob.includes("SECRET") && !blob.includes(conv) && !blob.includes(amie) && !blob.includes(yao), "the dashboard carries no message text, conversation or member id");

// Live feed: public actions, never messages or calls.
const feed = (await as(owner, () => sql(`select * from owner_activity(now() - interval '1 hour', 50)`))).rows;
const kinds = new Set(feed.map((r) => r.kind));
assert(kinds.has("signup") && kinds.has("post") && kinds.has("like") && kinds.has("follow"), "feed shows public actions " + [...kinds]);
assert(![...kinds].some((k) => /message|call|conversation/.test(k)), "feed has no message or call events");
assert(!JSON.stringify(feed).includes("SECRET") && !JSON.stringify(feed).includes(conv), "feed carries no message text or conversation");
assert(feed.find((r) => r.kind === "like").target_handle === "akissi", "a like names whose post");
assert((await as(owner, () => sql(`select * from owner_activity(now() + interval '1 minute', 50)`))).rows.length === 0, "since filters");

// Nobody else.
for (const [u, who] of [[adm, "an admin"], [amie, "a member"], [null, "signed out"]]) {
  await fails(() => as(u, () => sql(`select owner_dashboard()`)), `${who} reading the dashboard`);
  await fails(() => as(u, () => sql(`select * from owner_activity()`)), `${who} reading the feed`);
}
for (const t of ["activity_days", "call_stats"]) {
  await fails(() => as(amie, () => sql(`select * from ${t}`)), `a member reading ${t}`);
  await fails(() => as(owner, () => sql(`select * from ${t}`)), `even the owner reading ${t} rows directly`);
}
await fails(() => as(amie, () => sql(`insert into call_stats (id) values (gen_random_uuid())`)), "a member writing call_stats");

// The server (service role, lib/call-actions.ts) records and closes calls: 0025 grants it.
await db.exec(`set role service_role`);
try {
  const id = (await sql(`insert into call_stats (id, video) values (gen_random_uuid(), false) returning id`)).rows[0].id;
  await sql(`update call_stats set outcome = 'missed', ended_at = now() where id = $1`, [id]);
  assert((await sql(`select outcome from call_stats where id = $1`, [id])).rows[0].outcome === "missed", "service role records a call");
} finally { await db.exec(`reset role`); }

console.log(`command center: ${passed} checks passed`);
