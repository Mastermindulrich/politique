// Checks for 0014_dm_reactions_stickers.sql: every migration is applied to an in-process
// Postgres (PGlite), then members react to messages and send stickers and GIFs, and try,
// as the browser could, what they must not.
// Run: node tests/reactions.test.mjs
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { unaccent } from "@electric-sql/pglite/contrib/unaccent";
import { readFileSync } from "node:fs";

const db = new PGlite({ extensions: { citext, pg_trgm, unaccent } });
const sql = (s, p) => db.query(s, p);
const file = (f) => readFileSync(new URL(`../supabase/${f}`, import.meta.url), "utf8");

await db.exec(`
  create schema auth; create schema storage;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, phone text, phone_confirmed_at timestamptz, raw_user_meta_data jsonb, last_sign_in_at timestamptz);
  create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  create or replace function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
  create publication supabase_realtime;
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
`);
for (const m of ["0001_schema", "0002_auth_email_log", "0003_control_center", "0004_notifications", "0005_owner_badge",
  "0006_dm_attachments", "0007_social_features", "0008_speed", "0009_office_mandates", "0010_office_accounts",
  "0011_commune_showcases", "0012_security", "0013_push_likes_reposts", "0014_dm_reactions_stickers", "0014_dm_reactions_stickers"]) {
  await db.exec(file(`migrations/${m}.sql`)); // 0014 twice: safe to run again
}
await db.exec(file("seed/ci_geo.sql"));
await db.exec(`set search_path = politique, public;
  grant usage on schema auth, storage to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;`);

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT: " + m); passed++; };
const as = async (uid, fn) => {
  await db.exec(`set role authenticated; select set_config('app.uid', '${uid ?? ""}', false), set_config('request.jwt.claims', '{"role":"authenticated"}', false)`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('app.uid', '', false), set_config('request.jwt.claims', '', false)`); }
};
const fails = async (fn, m) => { let ok = false; try { await fn(); } catch (e) { ok = true; if (process.env.WHY) console.log(m, "→", e.message); } assert(ok, "should be refused: " + m); };
const one = async (s, p) => (await sql(s, p)).rows[0];
const join = async (email, meta) => {
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", ...meta }])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};

const awa = await join("awa@x.ci", { handle: "awa", display_name: "Awa Koné" });
const yao = await join("yao@x.ci", { handle: "yao", display_name: "Yao Kouassi" });
const out = await join("out@x.ci", { handle: "dehors", display_name: "Personne Dehors" });
const conv = (await as(awa, () => one(`select get_or_create_dm($1) id`, [yao]))).id;
const msg = (await as(awa, () => one(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'On est ensemble') returning id`, [conv, awa]))).id;
const react = (uid, e) => as(uid, () => one(`select set_message_reaction($1, $2) r`, [msg, e]));
const mine = (uid) => as(uid, () => one(`select emoji from message_reactions where message_id = $1 and user_id = $2`, [msg, uid]));

// --- Reactions -------------------------------------------------------------------------
assert((await react(yao, "❤️")).r === "❤️", "a member reacts");
assert((await mine(yao)).emoji === "❤️", "the reaction is stored");
assert((await react(yao, "👍🏾")).r === "👍🏾", "another emoji (skin tone) replaces it");
assert((await as(yao, () => one(`select count(*)::int n from message_reactions where message_id = $1`, [msg]))).n === 1, "one reaction per member and message");
await react(awa, "😂");
assert((await as(awa, () => one(`select count(*)::int n from message_reactions where conversation_id = $1`, [conv]))).n === 2, "members see every reaction of the conversation");
assert((await as(out, () => one(`select count(*)::int n from message_reactions`))).n === 0, "outsiders see none");
await fails(() => react(out, "👍"), "an outsider reacting");
await fails(() => as(yao, () => sql(`insert into message_reactions (message_id, user_id, conversation_id, emoji) values ($1, $2, $3, '👍')`, [msg, out, conv])), "writing the table directly");
await fails(() => as(yao, () => sql(`update message_reactions set emoji = '💩' where user_id = $1`, [awa])), "changing someone else's reaction");
await fails(() => as(yao, () => sql(`delete from message_reactions where user_id = $1`, [awa])), "deleting someone else's reaction");
assert((await mine(awa)).emoji === "😂", "and it is still there");
for (const bad of ["abc", "<b>", "👍 👍", "https://x", "😀".repeat(9)]) await fails(() => react(yao, bad), `reaction ${JSON.stringify(bad)}`);
assert((await react(yao, null)).r === null && !(await mine(yao)), "null removes one's own reaction");
await sql(`update messages set deleted_at = now() where id = $1`, [msg]);
await fails(() => react(yao, "👍"), "reacting to a deleted message");
await sql(`update messages set deleted_at = null where id = $1`, [msg]);
await sql(`update profiles set suspended_until = now() + interval '1 day' where id = $1`, [yao]).catch(() => null);
if ((await one(`select is_suspended($1) s`, [yao])).s) {
  await fails(() => react(yao, "👍"), "a suspended member reacting");
  await sql(`update profiles set suspended_until = null where id = $1`, [yao]);
}
await sql(`delete from messages where id = $1`, [msg]);
assert((await one(`select count(*)::int n from message_reactions where message_id = $1`, [msg])).n === 0, "reactions go with their message");

// --- Stickers and GIFs -----------------------------------------------------------------
const send = (media, text = "") => as(awa, () => one(`insert into messages (conversation_id, sender_id, text, media) values ($1, $2, $3, $4) returning id`, [conv, awa, text, JSON.stringify(media)]));
await send([{ type: "sticker", id: "noto/1f602" }]);
await send([{ type: "sticker", id: "politique/akwaba" }]);
await send([{ type: "gif", id: "abc123", url: "https://media2.giphy.com/media/v1.Y2lk/abc123/200w.webp?cid=1&rid=200w.webp&ct=g", width: 200, height: 150, title: "Bravo" }]);
await send([{ type: "image", path: `${conv}/${awa}/photo.jpg`, name: "photo.jpg" }]);
await fails(() => send([{ type: "sticker", id: "../../etc" }]), "a sticker outside the packs");
await fails(() => send([{ type: "sticker", id: "noto/1f602", url: "https://evil.example/x.png" }]), "a sticker carrying a url");
await fails(() => send([{ type: "gif", id: "x", url: "https://evil.example/x.gif" }]), "a GIF from another site");
await fails(() => send([{ type: "gif", id: "x", url: "https://media.giphy.com.evil.example/x.gif" }]), "a GIF from a look-alike host");
await fails(() => send([{ type: "sticker", id: "noto/1f602" }, { type: "image", path: `${conv}/${awa}/a.jpg` }]), "a sticker together with a photo");
await fails(() => send([{ type: "image", path: `${conv}/${yao}/a.jpg` }]), "a photo from someone else's folder (0006 still applies)");
await fails(() => send([{ type: "image", path: `${conv}/${awa}/a.jpg`, url: "https://x" }]), "a photo with a url");
await fails(() => send([{ type: "video", path: `${conv}/${awa}/a.mp4` }]), "an unknown kind");

console.log(`reactions OK: ${passed} checks passed`);
await db.close();
