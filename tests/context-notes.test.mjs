// Checks for 0023_context_notes.sql: Notes de contexte (writing, rating, privacy) and the scorer
// writing its results back. Run: node tests/context-notes.test.mjs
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
await db.exec(readFileSync(new URL("0023_context_notes.sql", dir), "utf8")); // safe to run twice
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


const age = (uid, days) => sql(`update profiles set created_at = now() - make_interval(days => $2) where id = $1`, [uid, days]);
const auteur = await join("auteur@x.ci", "depute_x");
const ecrivain = await join("ecr@x.ci", "verificateur");
const nouveau = await join("new@x.ci", "tout_nouveau");
const raters = [];
for (let i = 0; i < 6; i++) raters.push(await join(`r${i}@x.ci`, `lecteur_${i}`));
for (const u of [auteur, ecrivain, ...raters]) await age(u, 30);
await age(nouveau, 1);
const p1 = await post(auteur, "Le taux de chômage a baissé de 50 % cette année.");

const write = (uid, pid, text = "Selon l'INS, la baisse est de 2 points, pas de 50 %.", src = "https://www.ins.ci/chomage", kind = "trompeur") =>
  as(uid, () => one(`select write_note($1, $2, $3, $4) id`, [pid, text, src, kind]));

// 1. Writing.
const n1 = (await write(ecrivain, p1)).id;
assert(n1, "a member can propose a note");
await fails(() => write(ecrivain, p1, "Deuxième note sur le même post, refusée."), "two notes on one post");
await fails(() => write(auteur, p1), "a note on one's own post");
await fails(() => write(nouveau, p1), "an account under 7 days");
await fails(() => write(raters[0], p1, "court"), "a note under 10 characters");
await fails(() => write(raters[0], p1, "Pas de source fiable ici, désolé.", "javascript:alert(1)"), "a source that is not a web link");
await fails(() => write(raters[0], p1, "Une note avec une classification inventée.", "https://a.ci", "propagande"), "an unknown classification");
await fails(() => as(null, () => one(`select write_note($1, 'Texte assez long pour passer', 'https://a.ci', 'trompeur')`, [p1])), "signed out");
for (let i = 0; i < 5; i++) await write(raters[5], await post(auteur, `Post numéro ${i}`), `Note numéro ${i} avec une source.`);
await fails(async () => write(raters[5], await post(auteur, "Encore un"), "Sixième note du jour, refusée."), "more than 5 notes a day");

// 2. Privacy: nobody reads the tables, nobody learns who wrote or rated.
await fails(() => as(raters[0], () => sql(`select * from context_notes`)), "members read the notes table");
await fails(() => as(raters[0], () => sql(`select * from note_ratings`)), "members read the ratings table");
const seen = await as(raters[0], () => sql(`select * from notes_for_post($1)`, [p1]));
assert(seen.rows.length === 1 && !("author_id" in seen.rows[0]), "notes_for_post never returns the author");
assert(seen.rows[0].can_rate === true && seen.rows[0].mine === false, "a reader can rate it");
const mineRow = (await as(ecrivain, () => sql(`select * from notes_for_post($1)`, [p1]))).rows[0];
assert(mineRow.mine === true && mineRow.can_rate === false, "the writer sees it as theirs and cannot rate it");
assert((await as(null, () => sql(`select * from notes_for_post($1)`, [p1]))).rows.length === 0, "signed out: notes waiting for ratings are not shown");
assert((await as(null, () => sql(`select * from shown_notes(array[$1]::uuid[])`, [p1]))).rows.length === 0, "nothing shown before it is rated helpful");

// 3. Rating.
const rate = (uid, nid, v) => as(uid, () => sql(`select rate_note($1, $2)`, [nid, v]));
await fails(() => rate(ecrivain, n1, 1), "rating one's own note");
await fails(() => rate(auteur, n1, 0), "the post's author rating notes on it");
await fails(() => rate(nouveau, n1, 1), "an account under 3 days");
await fails(() => rate(raters[0], n1, 0.7), "a value other than 0, 0.5 or 1");
for (const r of raters.slice(0, 5)) await rate(r, n1, 1);
await rate(raters[0], n1, 0.5);
assert((await one(`select count(*)::int c from note_ratings where note_id = $1`, [n1])).c === 5, "one rating per member, changed in place");
await rate(raters[0], n1, null);
assert((await one(`select count(*)::int c from note_ratings where note_id = $1`, [n1])).c === 4, "a rating can be withdrawn");
await rate(raters[0], n1, 1);
const queue = await as(raters[5], () => sql(`select * from notes_to_rate(50)`));
assert(queue.rows.some((r) => r.id === n1) && !queue.rows.some((r) => r.post_id && r.text.startsWith("Note numéro")), "notes_to_rate: others' notes, never one's own");
assert(!(await as(raters[1], () => sql(`select * from notes_to_rate(50)`))).rows.some((r) => r.id === n1), "notes_to_rate: never one already rated");

// 4. The scorer's results (as service role) decide what is shown.
await sql(`update context_notes set status = 'utile', intercept = 0.5, factor = 0.01, rating_count = 5 where id = $1`, [n1]);
const shown = await as(null, () => sql(`select * from shown_notes(array[$1]::uuid[])`, [p1]));
assert(shown.rows.length === 1 && shown.rows[0].source_url === "https://www.ins.ci/chomage", "a helpful note is shown to everyone, signed out too");
assert((await as(null, () => sql(`select * from notes_for_post($1)`, [p1]))).rows.length === 1, "signed out: the shown note is listed");
await as(ecrivain, () => sql(`select delete_my_note($1)`, [n1]));
assert((await one(`select count(*)::int c from context_notes where id = $1`, [n1])).c === 1, "a note already shown cannot be withdrawn by its writer");
const mine = await as(raters[5], () => sql(`select * from my_notes()`));
assert(mine.rows.length === 5, "my_notes lists one's own notes");
await as(raters[5], () => sql(`select delete_my_note($1)`, [mine.rows[0].id]));
assert((await as(raters[5], () => sql(`select * from my_notes()`))).rows.length === 4, "a note still waiting can be withdrawn");
await sql(`update profiles set suspended_until = now() + interval '1 day' where id = $1`, [raters[2]]);
await fails(() => rate(raters[2], n1, 0), "a suspended account");

console.log(`context-notes OK: ${passed} checks passed`);
