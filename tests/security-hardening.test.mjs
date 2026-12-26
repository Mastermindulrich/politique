// Checks for 0027_security_hardening.sql: every migration is applied to an in-process Postgres
// (PGlite), then visitors and members try, as a browser or a script could, what they must not.
// Run: node tests/security-hardening.test.mjs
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
await db.exec(readFileSync(new URL("0027_security_hardening.sql", dir), "utf8")); // safe to run twice
await db.exec(readFileSync(new URL("../supabase/seed/ci_geo.sql", import.meta.url), "utf8"));
await db.exec(`set search_path = politique, public;
  grant usage on schema auth, storage to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
  alter table storage.objects enable row level security;`);

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT: " + m); passed++; };
const run = async (role, uid, fn) => {
  await db.exec(`set role ${role}; select set_config('app.uid', '${uid ?? ""}', false), set_config('request.jwt.claims', '{"role":"${role}"}', false)`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('app.uid', '', false), set_config('request.jwt.claims', '', false)`); }
};
const as = (uid, fn) => run("authenticated", uid, fn);       // a signed-in member, as PostgREST runs them
const visitor = (fn) => run("anon", null, fn);                 // someone with only the public key
const server = (fn) => run("service_role", null, fn);          // the site's own server
const fails = async (fn, m, like) => {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  assert(err, "should be refused: " + m);
  if (like) assert(like.test(err.message), `${m}: refused for the expected reason (got "${err.message}")`);
};
const one = async (s, p) => (await sql(s, p)).rows[0];
const join = async (email, handle) => {
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", birth_date: "1990-01-01", handle, display_name: handle, vote_region_id: "1", vote_department_id: "1" }])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};
const BASE = "https://jkkuzpqhyoynvbysjhkb.supabase.co/storage/v1/object/public/politique-media/";

const awa = await join("awa@x.ci", "awa_kone");
const yao = await join("yao@x.ci", "yao_koffi");
const eve = await join("eve@x.ci", "eve_curieuse");

// --- 1. Who blocked whom stays private ----------------------------------------------
await as(awa, () => sql(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [awa, yao]));
assert((await as(awa, () => one(`select is_blocked_between($1, $2) b`, [awa, yao]))).b === true, "the person who blocked gets the answer");
assert((await as(yao, () => one(`select is_blocked_between($1, $2) b`, [awa, yao]))).b === true, "the blocked person's own checks still work (either order)");
assert((await as(yao, () => one(`select is_blocked_between($1, $2) b`, [yao, awa]))).b === true, "…in both orders");
assert((await as(eve, () => one(`select is_blocked_between($1, $2) b`, [awa, yao]))).b === false, "a third member learns nothing about two others");
assert((await visitor(() => one(`select is_blocked_between($1, $2) b`, [awa, yao]))).b === false, "a visitor learns nothing");
assert((await server(() => one(`select is_blocked_between($1, $2) b`, [awa, yao]))).b === true, "the server keeps the full answer (calls)");
assert((await one(`select is_blocked_between($1, $2) b`, [awa, yao])).b === true, "and so does the project's own SQL");
// The policies that rely on it still hold.
await fails(() => as(yao, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [yao, awa])), "following someone who blocked you");
await as(awa, () => sql(`insert into posts (author_id, kind, text) values ($1, 'post', 'Bonjour Cocody')`, [awa]));
assert((await as(yao, () => sql(`select id from posts where author_id = $1`, [awa]))).rows.length === 0, "a blocked member does not see the posts");
assert((await as(eve, () => sql(`select id from posts where author_id = $1`, [awa]))).rows.length === 1, "everyone else does");
assert((await visitor(() => sql(`select id from posts where author_id = $1`, [awa]))).rows.length === 1, "visitors too");

// --- 2. Views: once per member, never by a visitor ----------------------------------
const post = (await one(`select id from posts where author_id = $1`, [awa])).id;
const views = async () => (await one(`select view_count n from posts where id = $1`, [post])).n;
for (let i = 0; i < 25; i++) await visitor(() => sql(`select record_views($1)`, [[post]]));
assert((await views()) === 0, "a visitor's script cannot add views");
for (let i = 0; i < 25; i++) await as(eve, () => sql(`select record_views($1)`, [[post]]));
assert((await views()) === 1, "a member counts once, however many times they ask");
await as(eve, () => sql(`select record_views($1)`, [[post, post, post]]));
assert((await views()) === 1, "the same post three times in one call is one view");
await sql(`update post_impressions set seen_at = now() - interval '7 hours' where user_id = $1`, [eve]);
await as(eve, () => sql(`select record_views($1)`, [[post]]));
assert((await views()) === 2, "seen again after six hours: one more view");
await as(awa, () => sql(`select record_views($1)`, [[post]]));
assert((await views()) === 3, "another member is another view");
await as(eve, () => sql(`select record_views(null)`));
await as(eve, () => sql(`select record_views($1)`, [["00000000-0000-0000-0000-000000000001"]]));
assert((await views()) === 3, "nothing to count: no error, no change");

// --- 3. Lists have a ceiling -----------------------------------------------------------
await sql(`insert into posts (author_id, kind, text) select $1, 'post', 'budget communal numero ' || g from generate_series(1, 70) g`, [awa]);
assert((await visitor(() => sql(`select id from search_posts('budget', 100000)`))).rows.length === 50, "search returns 50 posts at most");
assert((await visitor(() => sql(`select id from search_posts('budget', -5)`))).rows.length === 1, "a negative limit is one row, not an error");
assert((await visitor(() => sql(`select id from search_posts('budget')`))).rows.length === 30, "the default stays 30");
assert((await visitor(() => sql(`select * from trending_hashtags(null, 100000)`))).rows.length <= 50, "trends are capped");
assert((await as(eve, () => sql(`select id from suggested_profiles(100000)`))).rows.length <= 50, "suggestions are capped");

// --- 4. A block closes the conversation that already existed ------------------------
const fan = await join("fan@x.ci", "fan_insistant");
const cid = (await as(fan, () => one(`select get_or_create_dm($1) id`, [eve]))).id;
await as(fan, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Bonjour')`, [cid, fan]));
await as(eve, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Bonjour')`, [cid, eve]));
await as(eve, () => sql(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [eve, fan]));
assert((await as(fan, () => one(`select dm_open($1) o`, [cid]))).o === false, "the conversation is closed for the blocked person");
assert((await as(eve, () => one(`select dm_open($1) o`, [cid]))).o === false, "and for the person who blocked");
await fails(() => as(fan, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Réponds-moi')`, [cid, fan])), "a blocked person writing in the old conversation", /row-level security/);
await fails(() => as(eve, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Stop')`, [cid, eve])), "writing to someone you blocked", /row-level security/);
await fails(() => as(fan, () => sql(`select get_or_create_dm($1)`, [eve])), "reopening it", /blocked/);
assert((await as(fan, () => sql(`select id from messages where conversation_id = $1`, [cid]))).rows.length === 2, "earlier messages stay readable");
await as(eve, () => sql(`delete from blocks where blocker_id = $1 and blocked_id = $2`, [eve, fan]));
await as(fan, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Merci')`, [cid, fan]));
assert(true, "unblocking reopens it");
// Groups are not closed by a block between two of their members.
const grp = (await as(awa, () => one(`select create_group('Quartier', $1) id`, [[eve, fan]]))).id;
await as(eve, () => sql(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [eve, fan]));
await as(fan, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Bonjour le groupe')`, [grp, fan]));
assert((await as(fan, () => one(`select dm_open($1) o`, [grp]))).o === true, "a group stays open");
await fails(() => as(awa, () => sql(`select get_or_create_dm($1)`, ["00000000-0000-0000-0000-00000000dead"])), "a conversation with nobody", /invalid/);
await sql(`update profiles set suspended_until = now() + interval '1 day' where id = $1`, [fan]);
await fails(() => as(fan, () => sql(`select get_or_create_dm($1)`, [awa])), "a suspended member opening a conversation", /suspended/);
assert((await as(fan, () => one(`select get_or_create_dm($1) id`, [eve]).catch((e) => ({ id: e.message })))).id === "blocked", "the block still answers first");
await sql(`update profiles set suspended_until = null where id = $1`, [fan]);

// --- 5. Photos and links only from POLITIQUE's storage ------------------------------
const mine = `${BASE}${eve}/avatar-1765000000000.jpg`;
await as(eve, () => sql(`update profiles set avatar_url = $1, banner_url = $2 where id = $3`, [mine, `${BASE}${eve}/banner-1765000000000.webp`, eve]));
assert((await one(`select avatar_url from profiles where id = $1`, [eve])).avatar_url === mine, "a photo from the bucket is saved");
for (const bad of [
  "https://evil.example/pixel.gif",
  "https://evil.example/storage/v1/object/public/politique-media/x/y.jpg",
  "https://jkkuzpqhyoynvbysjhkb.supabase.co.evil.example/storage/v1/object/public/politique-media/x/y.jpg",
  "http://jkkuzpqhyoynvbysjhkb.supabase.co/storage/v1/object/public/politique-media/x/y.jpg",
  `${BASE}../../../auth/v1/logout`,
  `${BASE}x/%2e%2e/y.jpg`,
  `${BASE}x/y.jpg?download=1`,
  `${BASE}x/y.jpg#a`,
  `${BASE}x/y z.jpg`,
  `${BASE}x`,
  "javascript:alert(1)",
  "data:image/svg+xml,<svg/>",
  `${BASE}x/${"a".repeat(400)}.jpg`,
]) {
  await fails(() => as(eve, () => sql(`update profiles set avatar_url = $1 where id = $2`, [bad, eve])), `avatar ${bad.slice(0, 60)}`, /invalid_image/);
  await fails(() => as(eve, () => sql(`update profiles set banner_url = $1 where id = $2`, [bad, eve])), `banner ${bad.slice(0, 60)}`, /invalid_image/);
  await fails(() => as(eve, () => sql(`insert into posts (author_id, kind, text, media) values ($1, 'post', 'photo', $2)`, [eve, JSON.stringify([{ type: "image", url: bad }])])), `post media ${bad.slice(0, 60)}`, /invalid_media/);
  await fails(() => as(eve, () => sql(`insert into posts (author_id, kind, text, media) values ($1, 'post', 'video', $2)`, [eve, JSON.stringify([{ type: "video", url: `${BASE}${eve}/v.mp4`, poster: bad }])])), `video poster ${bad.slice(0, 60)}`, /invalid_media/);
}
await as(eve, () => sql(`update profiles set avatar_url = '' where id = $1`, [eve]));
assert((await one(`select avatar_url from profiles where id = $1`, [eve])).avatar_url === null, "an empty photo is no photo");
// Photos set by the project itself (editorial accounts) are left alone, and stay when the member edits something else.
await sql(`update profiles set avatar_url = 'https://www.politique-ci.com/icons/icon-512.png' where id = $1`, [eve]);
await as(eve, () => sql(`update profiles set bio = 'Abidjan', avatar_url = 'https://www.politique-ci.com/icons/icon-512.png' where id = $1`, [eve]));
assert((await one(`select bio from profiles where id = $1`, [eve])).bio === "Abidjan", "an unchanged photo does not block saving the profile");

const good = [{ type: "image", url: `${BASE}${eve}/1765000000000-ab12cd.jpg`, alt: "Marché", width: 1200, height: 900, thumbhash: "abcd" }, { type: "video", url: `${BASE}${eve}/1765000000001-ef34gh.mp4` }];
await as(eve, () => sql(`insert into posts (author_id, kind, text, media) values ($1, 'post', 'Le marché ce matin', $2)`, [eve, JSON.stringify(good)]));
await as(eve, () => sql(`insert into posts (author_id, kind, text) values ($1, 'post', 'Sans photo')`, [eve]));
assert(true, "posts with the app's own uploads, or none, go through");
for (const [m, why] of [
  [[{ type: "gif", url: `${BASE}${eve}/a.gif` }], "an unknown media type"],
  [[{ type: "image" }], "no address"],
  [["https://evil.example/a.jpg"], "a bare string"],
  [{ type: "image", url: `${BASE}${eve}/a.jpg` }, "not a list"],
  [Array.from({ length: 5 }, (_, i) => ({ type: "image", url: `${BASE}${eve}/${i}.jpg` })), "five files"],
  [[{ type: "image", url: `${BASE}${eve}/a.jpg`, alt: "x".repeat(401) }], "an endless description"],
]) {
  await fails(() => as(eve, () => sql(`insert into posts (author_id, kind, text, media) values ($1, 'post', 'x', $2)`, [eve, JSON.stringify(m)])), why, /invalid_media/);
}
await server(() => sql(`insert into posts (author_id, kind, text, media) values ($1, 'post', 'Depuis le partage', $2)`, [eve, JSON.stringify([{ type: "image", url: `${BASE}${eve}/share.jpg` }])]));
assert(true, "the server's own posts (share sheet) are unchanged");

// Website: a plain link.
for (const [given, saved] of [["example.ci", "https://example.ci"], ["  https://mairie.ci/cocody  ", "https://mairie.ci/cocody"], ["HTTP://Old.ci", "HTTP://Old.ci"], ["", null]]) {
  await as(eve, () => sql(`update profiles set website = $1 where id = $2`, [given, eve]));
  assert((await one(`select website from profiles where id = $1`, [eve])).website === saved, `website ${JSON.stringify(given)} is saved as ${JSON.stringify(saved)}`);
}
for (const bad of ["javascript:alert(1) //", "https://a.ci/<script>", 'https://a.ci/"onmouseover=', "https://a.ci/ b", "https://" + "a".repeat(200) + ".ci"]) {
  await fails(() => as(eve, () => sql(`update profiles set website = $1 where id = $2`, [bad, eve])), `website ${bad.slice(0, 40)}`, /invalid_website/);
}
// "javascript:x" without a space becomes https://javascript:x, a dead link and nothing else.
await as(eve, () => sql(`update profiles set website = 'javascript:alert(1)' where id = $1`, [eve]));
assert((await one(`select website from profiles where id = $1`, [eve])).website.startsWith("https://"), "a script address can never be stored as one");

// An idea's photo.
const commune = (await one(`select id from ci_communes order by id limit 1`)).id;
const ideaCols = (await sql(`select column_name from information_schema.columns where table_schema = 'politique' and table_name = 'propositions'`)).rows.map((r) => r.column_name);
if (ideaCols.includes("photo_url") && ideaCols.includes("commune_id")) {
  const idea = (photo) => as(eve, () => sql(`insert into propositions (author_id, commune_id, title, body, photo_url) values ($1, $2, 'Un lampadaire rue 12', 'La rue est sombre le soir, un lampadaire aiderait.', $3)`, [eve, commune, photo]));
  await idea(`${BASE}${eve}/1765000000002-idea01.jpg`);
  await fails(() => idea("https://evil.example/pixel.gif"), "an idea's photo hosted elsewhere", /invalid_image|check/);
}

// Source links.
await fails(() => sql(`insert into promise_updates (promise_id, author_id, text, source_url) values (gen_random_uuid(), $1, 'x', 'javascript:alert(1)')`, [eve]), "a script as a source link", /promise_updates_source_url_http|violates/);

// --- 6. Notification addresses --------------------------------------------------------
const sub = (uid, endpoint) => as(uid, () => sql(`select save_push_subscription($1, 'p256', 'auth', 'test')`, [endpoint]));
for (const ok of ["https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/QOabc", "https://updates.push.services.mozilla.com/wpush/v2/abc",
  "https://wns2-par02p.notify.windows.com/w/?token=abc", "https://native.invalid/ios/abcdef", "https://native.invalid/ios-voip/abcdef"]) {
  await sub(eve, ok);
}
assert((await one(`select count(*)::int n from push_subscriptions where user_id = $1`, [eve])).n === 6, "browsers' and phones' push services are accepted");
for (const bad of ["https://evil.example/hook", "https://fcm.googleapis.com.evil.example/x", "https://169.254.169.254/latest/meta-data", "https://localhost/x",
  "https://evil.example/?https://fcm.googleapis.com/", "http://fcm.googleapis.com/fcm/send/abc"]) {
  await fails(() => sub(eve, bad), `push address ${bad}`, /invalid subscription/);
}
for (let i = 0; i < 30; i++) {
  await sql(`select set_config('app.now', '', false)`);
  await sub(awa, `https://fcm.googleapis.com/fcm/send/device-${i}`);
  await sql(`update push_subscriptions set created_at = now() - make_interval(secs => $2) where endpoint = $1`, [`https://fcm.googleapis.com/fcm/send/device-${i}`, 1000 - i]);
}
const kept = (await sql(`select endpoint from push_subscriptions where user_id = $1`, [awa])).rows.map((r) => r.endpoint);
assert(kept.length <= 21 && kept.length >= 20, `a member keeps about 20 devices (${kept.length})`);
assert(kept.includes("https://fcm.googleapis.com/fcm/send/device-29") && !kept.includes("https://fcm.googleapis.com/fcm/send/device-0"), "the most recent ones");
await fails(() => visitor(() => sql(`select save_push_subscription('https://fcm.googleapis.com/fcm/send/x', 'a', 'b')`)), "a visitor registering a device");

// --- 7. The server's rate limits ------------------------------------------------------
const hit = (k, max, win) => server(() => one(`select rate_hit($1, $2, $3) ok`, [k, max, win])).then((r) => r.ok);
const answers = [];
for (let i = 0; i < 7; i++) answers.push(await hit("code:abc", 5, 3600));
assert(answers.join() === "true,true,true,true,true,false,false", "five allowed in the window, then refused: " + answers.join());
assert((await hit("code:other", 5, 3600)) === true, "another key has its own count");
await sql(`update rate_buckets set bucket = bucket - interval '2 hours' where k = 'code:abc'`);
assert((await hit("code:abc", 5, 3600)) === true, "a new window starts from zero");
await fails(() => as(eve, () => sql(`select rate_hit('x', 1, 60)`)), "a member calling the limiter", /permission denied/);
await fails(() => visitor(() => sql(`select rate_hit('x', 1, 60)`)), "a visitor calling the limiter", /permission denied/);
await fails(() => as(eve, () => sql(`select * from rate_buckets`)), "a member reading the counters", /permission denied/);
await fails(() => visitor(() => sql(`delete from rate_buckets`)), "a visitor clearing the counters", /permission denied/);

// --- 8. Read receipts switch ----------------------------------------------------------
await as(eve, () => sql(`update profiles set read_receipts = false where id = $1`, [eve]));
assert((await one(`select read_receipts r from profiles where id = $1`, [eve])).r === false, "a member can turn read receipts off");
await fails(() => as(eve, () => sql(`update profiles set read_receipts = false where id = $1`, [awa])).then((r) => { if (!r.affectedRows) throw new Error("no row"); }), "…only their own");
await fails(() => as(eve, () => sql(`update profiles set verified = true where id = $1`, [eve])), "and still nothing the system owns", /permission denied/);

// --- 9. The media bucket's file list --------------------------------------------------
await sql(`insert into storage.objects (bucket_id, name) values ('politique-media', $1), ('politique-media', $2), ('politique-media', $3)`, [`${eve}/a.jpg`, `${eve}/b.jpg`, `${awa}/c.jpg`]);
assert((await as(eve, () => sql(`select name from storage.objects where bucket_id = 'politique-media'`))).rows.length === 2, "a member lists their own files only");
assert((await visitor(() => sql(`select name from storage.objects where bucket_id = 'politique-media'`)).then((r) => r.rows.length, () => 0)) === 0, "a visitor lists nothing");
await sql(`update profiles set is_admin = true where id = $1`, [awa]);
assert((await as(awa, () => sql(`select name from storage.objects where bucket_id = 'politique-media'`))).rows.length === 3, "an administrator sees them all (moderation)");
await sql(`update profiles set is_admin = false where id = $1`, [awa]);

// --- 10. Functions closed to the public API -------------------------------------------
const can = async (role, sig) => (await one(`select has_function_privilege($1, $2, 'execute') ok`, [role, sig])).ok;
const triggers = (await sql(`select p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'politique' and p.prorettype = 'trigger'::regtype`)).rows.map((r) => r.sig);
assert(triggers.length > 20, `trigger functions found (${triggers.length})`);
for (const sig of triggers) {
  assert(!(await can("anon", sig)) && !(await can("authenticated", sig)), `${sig} cannot be called through the API`);
}
for (const sig of ["mod_notify(uuid, notification_type, uuid)", "mod_suspend(uuid, timestamptz, text)", "review_verification(uuid, boolean, text)", "get_or_create_dm(uuid)",
  "join_politique(jsonb)", "hide_reply(uuid, boolean)", "set_reply_policy(uuid, text)", "follow_pack(text)", "mark_notifications_read()"]) {
  assert(!(await can("anon", sig)), `${sig} is closed to visitors`);
  assert(await can("authenticated", sig), `${sig} still works for members`);
}
assert(!(await can("anon", "send_document_reminders()")) && !(await can("authenticated", "send_document_reminders()")) && (await can("service_role", "send_document_reminders()")), "the reminders job is the server's only");
await fails(() => visitor(() => sql(`select send_document_reminders()`)), "a visitor running the reminders job", /permission denied/);
// What public pages and the policies need stays open.
for (const sig of ["is_admin()", "is_moderator()", "is_blocked_between(uuid, uuid)", "follows_user(uuid, uuid)", "feature_allowed(text)", "is_suspended(uuid)",
  "search_posts(text, integer)", "search_profiles(text, integer)", "trending_hashtags(smallint, integer)", "suggested_profiles(integer)", "record_views(uuid[])",
  "handle_available(text)", "shown_notes(uuid[])", "barometer_results(uuid)", "unread_counts()", "follow_pack_people(text)", "post_media_ok(jsonb)"]) {
  assert(await can("anon", sig), `${sig} stays available to public pages`);
}
// And the triggers still fire for members after the revoke.
await as(eve, () => sql(`insert into posts (author_id, kind, text) values ($1, 'post', 'Après le durcissement #abidjan')`, [eve]));
assert((await one(`select hashtags from posts where author_id = $1 and text like 'Après%'`, [eve])).hashtags.includes("abidjan"), "triggers still run on a member's post");
await as(eve, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [eve, awa]));
assert((await one(`select followers_count n from profiles where id = $1`, [awa])).n >= 1, "counters still update on a follow");

console.log(`security-hardening: ${passed} checks passed`);
