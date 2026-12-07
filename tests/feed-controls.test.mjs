// Checks for 0020_feed_controls.sql on an in-process Postgres (PGlite) with every migration applied:
// the new "Pour vous" rules (not interested, muted words, already seen, author diversity, new
// voices, stable pages), that other people's reports never bury a post, and "Sous le capot".
// Run: node tests/feed-controls.test.mjs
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
await db.exec(readFileSync(new URL("0020_feed_controls.sql", dir), "utf8")); // safe to run twice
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
// Posts are written straight in, with a chosen age and counters, as the trigger allows for the owner role.
const post = async (author, text, minutesAgo, likes = 0) =>
  (await one(`insert into posts (author_id, text, created_at, like_count) values ($1, $2, now() - ($3 || ' minutes')::interval, $4) returning id`, [author, text, String(minutesAgo), likes])).id;
const feed = (uid, before = null, lim = 30, off = 0) =>
  as(uid, async () => (await sql(`select * from feed_for_you($1, coalesce($2::timestamptz, now()), $3)`, [lim, before, off])).rows);

const me = await join("me@x.ci", "lecteur");
const big = await join("big@x.ci", "grandmedia");
const ami = await join("ami@x.ci", "ami");
const nouveau = await join("new@x.ci", "nouveau");
const autre = await join("autre@x.ci", "autre");
await sql(`update posts set view_count = 0`);

// A busy author with many posts, an author I follow, an old established author, a newcomer.
const bigPosts = [];
for (let i = 0; i < 6; i++) bigPosts.push(await post(big, `Annonce ${i} du gouvernement`, 30 + i, 40));
await sql(`update posts set view_count = 500 where author_id = $1`, [big]);
const amiPost = await post(ami, "Réunion de quartier samedi", 90, 2);
await as(me, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [me, ami]));
const newPost = await post(nouveau, "Bonjour, première publication", 20, 0);
const autrePost = await post(autre, "Le prix du garba a encore augmenté", 60, 5);
await sql(`update posts set view_count = 300 where author_id = $1`, [autre]);

// 1. Author diversity: the busy author does not take the first six places.
let f = await feed(me);
const firstSix = f.slice(0, 6).map((r) => r.post_id);
assert(firstSix.filter((id) => bigPosts.includes(id)).length < 6, "one author cannot fill the top of the feed");
assert(firstSix.includes(amiPost), "a followed author makes the top six");

// 2. New voice: the newcomer's fresh post is boosted and says why.
const nv = f.find((r) => r.post_id === newPost);
assert(nv && nv.reason === "nouvelle_voix", "a newcomer's fresh post is tagged nouvelle_voix");
assert(f.findIndex((r) => r.post_id === newPost) < f.findIndex((r) => r.post_id === autrePost), "the newcomer ranks above an established author with a similar post");

// 3. Not interested: the post disappears, the author is lowered, the author is read from the post.
await as(me, () => sql(`insert into not_interested (user_id, post_id, author_id) values ($1, $2, $3)`, [me, bigPosts[0], me]));
assert((await one(`select author_id from not_interested where post_id = $1`, [bigPosts[0]])).author_id === big, "the author is taken from the post, not the client");
const before3 = f.find((r) => r.post_id === bigPosts[1]).score;
f = await feed(me);
assert(!f.some((r) => r.post_id === bigPosts[0]), "a post marked not interested is gone");
assert(f.find((r) => r.post_id === bigPosts[1]).score < before3, "other posts by that author are lowered");
await fails(() => as(me, () => sql(`insert into not_interested (user_id, post_id) values ($1, $2)`, [ami, amiPost])), "marking for someone else");
assert((await as(ami, () => one(`select count(*)::int n from not_interested`))).n === 0, "others cannot read my not-interested list");

// 4. Muted words: accents, case and # do not matter; whole words only.
await as(me, () => sql(`insert into muted_words (user_id, word) values ($1, '#GARBA')`, [me]));
assert((await one(`select word from muted_words where user_id = $1`, [me])).word === "garba", "muted words are stored plain");
f = await feed(me);
assert(!f.some((r) => r.post_id === autrePost), "a post with a muted word is removed");
const garbage = await post(autre, "Les garbages ne sont pas ramassés", 10, 0);
f = await feed(me);
assert(f.some((r) => r.post_id === garbage), "a longer word that only contains the muted one stays");
assert((await as(ami, () => sql(`select has_muted_word('garba') m`))).rows[0].m === false, "muted words only apply to their owner");
await fails(() => as(me, () => sql(`insert into muted_words (user_id, word) values ($1, '#')`, [me])), "an empty muted word");

// 5. Already seen: posts seen before this session sink; pages within a session stay stable.
const anchor = (await one(`select now() t`)).t;
const scores0 = new Map((await feed(me, anchor)).map((r) => [r.post_id, r.score]));
const page1 = (await feed(me, anchor, 3, 0)).map((r) => r.post_id);
await as(me, () => sql(`select record_views($1::uuid[])`, [page1]));
const page2 = (await feed(me, anchor, 3, 3)).map((r) => r.post_id);
assert(!page2.some((id) => page1.includes(id)), "views recorded during a session do not reshuffle the next page");
assert((await one(`select count(*)::int n from post_impressions where user_id = $1`, [me])).n === page1.length, "impressions are recorded for the viewer");
await sql(`update post_impressions set seen_at = now() - interval '1 day' where user_id = $1`, [me]);
const fresh = await feed(me, anchor);
const seenNow = fresh.find((r) => r.post_id === page1[0]);
assert(seenNow && seenNow.score < scores0.get(page1[0]) * 0.2, "a post seen yesterday sinks");
assert(fresh.length === scores0.size, "seen posts sink but do not vanish, so a quiet day never shows an empty feed");
await as(null, () => sql(`select record_views($1::uuid[])`, [[amiPost]]));
assert((await one(`select count(*)::int n from post_impressions`)).n === page1.length, "signed-out views add no impressions");

// 6. Other people's reports never bury a post for me.
const target = await post(ami, "Le maire n'a pas tenu sa promesse", 40, 3);
const t6 = (await one(`select now() t`)).t;
const scoreBefore = (await feed(me, t6)).find((r) => r.post_id === target).score;
for (const u of [big, nouveau, autre]) await as(u, () => sql(`insert into reports (reporter_id, post_id, reason) values ($1, $2, 'spam')`, [u, target]));
const scoreAfter = (await feed(me, t6)).find((r) => r.post_id === target).score;
assert(Math.abs(scoreAfter - scoreBefore) < 1e-9, "reports by others do not change my feed");
await as(me, () => sql(`insert into reports (reporter_id, post_id, reason) values ($1, $2, 'spam')`, [me, target]));
assert((await feed(me, t6)).find((r) => r.post_id === target).score < scoreBefore, "an author I reported is lowered for me");

// 7. Signed out still gets a feed.
assert((await feed(null)).length > 0, "visitors get a feed");

// 8. Sous le capot.
await sql(`update profiles set is_moderator = true where id = $1`, [big]);
await sql(`insert into post_labels (post_id, label, note, labeled_by) values ($1, 'contexte', 'Le budget a été voté en mars.', $2)`, [target, big]);
await sql(`update posts set is_hidden = true where id = $1`, [amiPost]);
await sql(`insert into moderation_actions (moderator_id, target_user_id, post_id, action, reason) values ($1, $2, $3, 'hide_post', 'Insulte')`, [big, ami, amiPost]);
const rep = (await as(ami, () => one(`select my_visibility_report() r`))).r;
assert(rep.labels.length === 1 && rep.labels[0].by === "moderation" && rep.labels[0].label === "contexte", "labels on my posts are listed, with who applied them");
assert(rep.hidden_posts.length === 1 && rep.hidden_posts[0].reason === "Insulte", "hidden posts come with the reason");
assert(rep.actions.length === 1 && rep.actions[0].action === "hide_post", "actions on my account are listed");
assert(rep.reports_90d.open === 4, "reports about me are counted");
assert(!JSON.stringify(rep).includes(big) && !JSON.stringify(rep).includes(me), "never says who reported or who moderated");
assert((await as(null, () => one(`select my_visibility_report() r`))).r === null, "nothing for visitors");

console.log(`feed-controls: ${passed} checks passed`);
