// Checks for 0028_lives.sql: a live's post tells the followers once, where the picture is on
// Cloudflare stays server-side, only the server writes, viewers are counted honestly, a silent
// phone ends the live, and only the owner changes the limits.
//
// Run: node tests/lives.test.mjs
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
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", birth_date: "1990-01-01", vote_region_id: "1", vote_department_id: "1", ...meta }])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};

await sql(`insert into owner_claims values ('ulrich@x.ci')`);
const owner = await join("ulrich@x.ci", { handle: "ulrich", display_name: "Ulrich" });
const aya = await join("aya@x.ci", { handle: "aya_k", display_name: "Aya Koné" });
const yao = await join("yao@x.ci", { handle: "yao_k", display_name: "Yao Kouadio" });
const awa = await join("awa@x.ci", { handle: "awa_t", display_name: "Awa Traoré" });
await as(yao, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [yao, aya]));
await as(awa, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [awa, aya]));

// Only the server starts a live.
await as(aya, () => fails(() => sql(`insert into lives (author_id, sfu_session) values ($1, 's')`, [aya]), "a member writing lives"));
const start = async (who, text) => {
  const live = (await one(`insert into lives (author_id, sfu_session, sfu_tracks) values ($1, 'cf-session', '{"video":"v","audio":"a"}') returning id`, [who])).id;
  const post = (await as(who, () => one(`insert into posts (author_id, kind, text, live_id, visibility, lang) values ($1, 'post', $2, $3, 'public', 'fr') returning id`, [who, text, live]))).id;
  return { live, post };
};
const a = await start(aya, "Budget 2027 : vos questions");
assert((await one(`select post_id from lives where id = $1`, [a.live])).post_id === a.post, "the live knows its post");

// Followers are told "est en direct", not "a publié"; and once, not at every restart.
const told = (await sql(`select user_id, type::text from notifications where post_id = $1 order by 1`, [a.post])).rows;
assert(told.length === 2 && told.every((n) => n.type === "live"), "two followers told with the live type, got " + JSON.stringify(told));
assert((await one(`select notif_category('live'::notification_type) c`)).c === "lives", "live notifications have their own switch");
await sql(`update lives set status = 'ended', ended_at = now() where id = $1`, [a.live]);
const b = await start(aya, "On reprend, la connexion a coupé");
assert(Number((await one(`select count(*) n from notifications where post_id = $1`, [b.post])).n) === 0, "no second notification within 30 minutes");

// A post cannot point at someone else's live.
await as(yao, () => fails(() => sql(`insert into posts (author_id, kind, text, live_id, visibility, lang) values ($1, 'post', 'à moi', $2, 'public', 'fr')`, [yao, b.live]), "a post on another member's live"));

// Members read who is live, never where the picture is.
const seen = await as(yao, () => one(`select id, status, viewers_now from lives where id = $1`, [b.live]));
assert(seen.status === "live", "a member reads the live");
await as(yao, () => fails(() => sql(`select sfu_session from lives where id = $1`, [b.live]), "a member reading the Cloudflare session"));
await as(yao, () => fails(() => sql(`select * from lives where id = $1`, [b.live]), "a member reading every column"));
await as(yao, () => fails(() => sql(`update lives set viewers_now = 9999 where id = $1`, [b.live]), "a member changing the viewer count"));
await as(yao, () => fails(() => sql(`select live_host_beat($1)`, [b.live]), "a member calling the streamer's beat"));
await as(yao, () => fails(() => sql(`select live_watch($1, 'x', null, 3000, 1000)`, [b.live]), "a member calling the watch counter"));

// Comments: everyone reads, only the server writes; a removed comment is gone for members.
await as(yao, () => fails(() => sql(`insert into live_messages (live_id, user_id, text) values ($1, $2, 'coucou')`, [b.live, yao]), "a member writing a comment directly"));
const c1 = (await one(`insert into live_messages (live_id, user_id, text) values ($1, $2, 'Bonjour de Yopougon') returning id`, [b.live, yao])).id;
assert((await as(awa, () => sql(`select text from live_messages where live_id = $1`, [b.live]))).rows.length === 1, "members read comments");
await sql(`update live_messages set deleted_at = now() where id = $1`, [c1]);
assert((await as(awa, () => sql(`select text from live_messages where live_id = $1`, [b.live]))).rows.length === 0, "a removed comment is hidden");

// Guests: members cannot put themselves on screen; requests are seen by the asker and the streamer only.
await as(yao, () => fails(() => sql(`insert into live_guests (live_id, user_id, status) values ($1, $2, 'live')`, [b.live, yao]), "a member putting themselves on screen"));
await sql(`insert into live_guests (live_id, user_id, status) values ($1, $2, 'requested')`, [b.live, yao]);
assert((await as(awa, () => sql(`select user_id from live_guests where live_id = $1`, [b.live]))).rows.length === 0, "another viewer does not see who asked");
assert((await as(aya, () => sql(`select user_id from live_guests where live_id = $1`, [b.live]))).rows.length === 1, "the streamer sees who asked");
assert((await as(yao, () => sql(`select user_id from live_guests where live_id = $1`, [b.live]))).rows.length === 1, "the asker sees their own request");
await sql(`update live_guests set status = 'live', joined_at = now(), sfu_session = 'g' where live_id = $1 and user_id = $2`, [b.live, yao]);
assert((await as(awa, () => sql(`select user_id from live_guests where live_id = $1`, [b.live]))).rows.length === 1, "everyone sees who is on screen");
await as(awa, () => fails(() => sql(`select sfu_session from live_guests where live_id = $1`, [b.live]), "a member reading a guest's Cloudflare session"));

// Viewer count: the people on screen are not viewers; a visitor counts once however often they report.
await sql(`select live_watch($1, 'visitor-1', null, 3140, 1090)`, [b.live]);
await sql(`select live_watch($1, 'visitor-1', null, 3140, 1090)`, [b.live]);
await sql(`select live_watch($1, 'awa', $2, 3140, 1090)`, [b.live, awa]);
await sql(`select live_watch($1, 'yao', $2, 3140, 1090)`, [b.live, yao]);
await sql(`select live_watch($1, 'aya', $2, 3140, 1090)`, [b.live, aya]);
let beat = (await one(`select live_host_beat($1) r`, [b.live])).r;
assert(beat.viewers === 2, "2 viewers (visitor + awa), guest and streamer left out; got " + beat.viewers);
assert((await one(`select viewers_peak from lives where id = $1`, [b.live])).viewers_peak === 2, "peak kept");

// Usage: 20 seconds watched by one viewer of two faces = 2 x 1090 kbit/s.
await sql(`update live_viewers set last_seen = now() - interval '20 seconds' where live_id = $1 and viewer = 'visitor-1'`, [b.live]);
const before = Number((await one(`select coalesce(sum(megabytes), 0) m from live_usage`)).m);
await sql(`select live_watch($1, 'visitor-1', null, 3140, 1090)`, [b.live]);
const used = Number((await one(`select sum(megabytes) m from live_usage`)).m) - before;
assert(used >= 5 && used <= 6, "about 5.5 MB for 20 s of two faces, got " + used);
// A phone cannot inflate the bill by claiming hours: at most 90 s per report.
await sql(`update live_viewers set last_seen = now() - interval '3 hours' where live_id = $1 and viewer = 'visitor-1'`, [b.live]);
await sql(`select live_watch($1, 'visitor-1', null, 3140, 1090)`, [b.live]);
assert(Number((await one(`select viewer_seconds s from lives where id = $1`, [b.live])).s) <= 110, "one report counts 90 s at most");

// A guest stays on screen as long as their phone says "still on screen", whatever the watch counter says.
await sql(`update live_guests set joined_at = now() - interval '5 minutes', seen_at = now() - interval '10 seconds' where live_id = $1 and user_id = $2`, [b.live, yao]);
await sql(`delete from live_viewers where live_id = $1 and user_id = $2`, [b.live, yao]);
beat = (await one(`select live_host_beat($1) r`, [b.live])).r;
assert(beat.gone.length === 0, "a guest whose phone still answers stays on screen: " + JSON.stringify(beat));

// An invitation nobody answered is withdrawn after 2 minutes; a request from someone who stopped watching is dropped.
await sql(`insert into live_guests (live_id, user_id, status, updated_at) values ($1, $2, 'invited', now() - interval '3 minutes')`, [b.live, awa]);
await sql(`insert into live_guests (live_id, user_id, status, updated_at) values ($1, $2, 'requested', now() - interval '3 minutes')`, [b.live, owner]);
beat = (await one(`select live_host_beat($1) r`, [b.live])).r;
assert(beat.expired.length === 1 && beat.expired[0] === awa, "the stale invitation is withdrawn and its member named: " + JSON.stringify(beat));
assert((await one(`select status from live_guests where live_id = $1 and user_id = $2`, [b.live, owner])).status === "left", "a request from someone no longer watching is dropped");
await sql(`insert into live_guests (live_id, user_id, status, updated_at) values ($1, $2, 'requested', now() - interval '3 minutes') on conflict (live_id, user_id) do update set status = 'requested', updated_at = excluded.updated_at`, [b.live, awa]);
await sql(`select live_watch($1, 'awa', $2, 3140, 1090)`, [b.live, awa]);
await sql(`select live_host_beat($1)`, [b.live]);
assert((await one(`select status from live_guests where live_id = $1 and user_id = $2`, [b.live, awa])).status === "requested", "a request from someone still watching stays");

// A viewer who stopped reporting is no longer counted; a guest whose phone went quiet leaves the screen.
await sql(`update live_viewers set last_seen = now() - interval '2 minutes' where live_id = $1`, [b.live]);
await sql(`update live_guests set seen_at = now() - interval '2 minutes' where live_id = $1 and status = 'live'`, [b.live]);
const v0 = (await one(`select lineup_version v from lives where id = $1`, [b.live])).v;
beat = (await one(`select live_host_beat($1) r`, [b.live])).r;
assert(beat.viewers === 0 && beat.gone.length === 1 && beat.gone[0] === yao && beat.version === v0 + 1, "stale viewers gone, quiet guest dropped, room told: " + JSON.stringify(beat));

// One live at a time per member: a second one cannot be created while the first is on air.
await fails(() => sql(`insert into lives (author_id, sfu_session) values ($1, 's2')`, [aya]), "a second live for a member already on air");

// The streamer's phone went quiet for a minute: the live is over (and not before).
await sql(`update lives set last_beat = now() - interval '50 seconds' where id = $1`, [b.live]);
await sql(`select lives_sweep()`);
assert((await one(`select status from lives where id = $1`, [b.live])).status === "live", "50 s of silence is still within the grace");
await sql(`update lives set last_beat = now() - interval '65 seconds' where id = $1`, [b.live]);
await sql(`select lives_sweep()`);
const over = await one(`select status, ended_by from lives where id = $1`, [b.live]);
assert(over.status === "ended" && over.ended_by === "timeout", "a silent live is closed");
// After an ended live the member can start another.
await sql(`insert into lives (author_id, sfu_session) values ($1, 's3')`, [aya]);
await as(yao, () => fails(() => sql(`select lives_sweep()`), "a member calling the sweep"));

// Settings: only the owner, and only sensible values.
await as(aya, () => fails(() => sql(`select owner_set_setting('lives', 'false'::jsonb)`), "a member switching lives off"));
await as(owner, () => sql(`select owner_set_setting('lives', 'false'::jsonb)`));
assert((await one(`select value from site_settings where key = 'lives'`)).value === false, "owner switches lives off");
await as(owner, () => sql(`select owner_set_setting('live_limits', '{"monthly_gb": 500, "max_height": 720}'::jsonb)`));
await as(owner, () => fails(() => sql(`select owner_set_setting('live_limits', '{"monthly_gb": 500, "max_height": 4320}'::jsonb)`), "an unknown picture height"));
await as(owner, () => fails(() => sql(`select owner_set_setting('live_limits', 'true'::jsonb)`), "limits that are not an object"));

// Deleting the post keeps the live's row out of the lists (its post is gone) without breaking anything.
await as(aya, () => sql(`update posts set deleted_at = now() where id = $1`, [a.post]));

console.log(`lives: ${passed} checks passed`);
await db.close();
