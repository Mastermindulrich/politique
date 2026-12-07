// Checks for 0022_conversation_controls.sql: who can reply, hidden replies, follow packs.
// Run: node tests/conversation-controls.test.mjs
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
await db.exec(readFileSync(new URL("0022_conversation_controls.sql", dir), "utf8")); // safe to run twice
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

const maire = await join("maire@x.ci", "maire_cocody");
const ami = await join("ami@x.ci", "ami_du_maire");
const citoyen = await join("cit@x.ci", "citoyen");
const troll = await join("troll@x.ci", "troll");
await as(maire, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [maire, ami]));

// 1. Who can reply.
const open_ = await post(maire, "Questions sur le budget ?");
await post(citoyen, "Oui, les routes", { parent: open_ });
assert(true, "everyone can reply by default");

const fol = await post(maire, "Réservé à mes contacts", { policy: "following" });
await post(ami, "Bien reçu", { parent: fol });
assert(true, "an account the author follows can reply");
await fails(() => post(citoyen, "Et moi ?", { parent: fol }), "someone the author does not follow");
const amiReply = (await one(`select id from posts where parent_id = $1`, [fol])).id;
await fails(() => post(citoyen, "Je passe par la réponse", { parent: amiReply }), "going round the rule by answering a reply");
await post(maire, "Merci à tous", { parent: amiReply });
assert(true, "the author can always reply in their conversation");

const men = await post(maire, "@citoyen votre avis ?", { policy: "mentioned" });
await post(citoyen, "Mon avis", { parent: men });
assert(true, "a mentioned account can reply");
await fails(() => post(ami, "Moi aussi", { parent: men }), "an account not mentioned");

const closed = await post(maire, "Annonce officielle", { policy: "nobody" });
await fails(() => post(ami, "Réponse", { parent: closed }), "replies closed");
assert((await as(citoyen, () => one(`select can_reply($1) c`, [closed]))).c === false, "can_reply says no");

const rp = await post(citoyen, "Réponse ouverte", { parent: open_, policy: "nobody" });
assert((await one(`select reply_policy from posts where id = $1`, [rp])).reply_policy === "everyone", "a reply never sets its own rule");

// The author changes the rule later; nobody else can.
await as(maire, () => sql(`select set_reply_policy($1, 'everyone')`, [closed]));
await post(ami, "Enfin", { parent: closed });
assert(true, "reopened replies work");
await fails(() => as(troll, () => sql(`select set_reply_policy($1, 'nobody')`, [open_])), "changing someone else's rule");
await fails(() => as(maire, () => sql(`select set_reply_policy($1, 'nobody')`, [rp])), "a rule on a reply");
await fails(() => as(maire, () => sql(`select set_reply_policy($1, 'tous')`, [open_])), "an unknown rule");

// 2. Hidden replies.
const insult = await post(troll, "Insulte", { parent: open_ });
await fails(() => as(citoyen, () => sql(`select hide_reply($1, true)`, [insult])), "hiding a reply in someone else's conversation");
await as(maire, () => sql(`select hide_reply($1, true)`, [insult]));
assert((await one(`select hidden_by_author h from posts where id = $1`, [insult])).h === true, "the author hid the reply");
assert((await as(troll, () => one(`select count(*)::int n from posts where id = $1 and deleted_at is null`, [insult]))).n === 1, "a hidden reply is not deleted");
await fails(() => as(troll, () => sql(`update posts set hidden_by_author = false where id = $1`, [insult])), "unhiding it yourself");
await as(maire, () => sql(`select hide_reply($1, false)`, [insult]));
assert((await one(`select hidden_by_author h from posts where id = $1`, [insult])).h === false, "and shown again");
const own = await post(maire, "Ma propre réponse", { parent: open_ });
await fails(() => as(maire, () => sql(`select hide_reply($1, true)`, [own])), "hiding your own reply (delete it instead)");
await fails(() => as(troll, () => sql(`insert into posts (author_id, kind, text, parent_id, hidden_by_author) values ($1, 'reply', 'x', $2, true)`, [troll, open_])).then(async () => {
  const h = (await one(`select hidden_by_author h from posts where author_id = $1 and text = 'x'`, [troll])).h;
  if (h === false) throw new Error("reset");
}), "creating a reply already hidden");

// 3. Follow packs.
await sql(`insert into officials (full_name, mandate, institution, rank, profile_id) values ('Ministre A', 'ministre', 'gouvernement', 1, $1), ('Ministre B', 'ministre', 'gouvernement', 2, $2), ('Ministre sans compte', 'ministre', 'gouvernement', 3, null)`, [maire, ami]);
const gov = (await as(citoyen, () => sql(`select id from follow_pack_people('gouvernement')`))).rows.map((r) => r.id);
assert(gov.length === 2 && gov.includes(maire) && gov.includes(ami), "the government pack lists the ministers with an account");
assert((await as(citoyen, () => one(`select follow_pack('gouvernement') n`))).n === 2, "follow everyone in one tap");
assert((await as(citoyen, () => one(`select follow_pack('gouvernement') n`))).n === 0, "twice follows nobody new");

const pack = (await as(ami, () => one(`insert into follow_packs (created_by, title) values ($1, 'Les citoyens actifs') returning id`, [ami]))).id;
await as(ami, () => sql(`insert into follow_pack_members (pack_id, profile_id) values ($1, $2), ($1, $3)`, [pack, citoyen, troll]));
await fails(() => as(troll, () => sql(`insert into follow_pack_members (pack_id, profile_id) values ($1, $2)`, [pack, maire])), "adding to someone else's pack");
await fails(() => as(troll, () => sql(`insert into follow_packs (created_by, title) values ($1, 'Faux')`, [ami])), "making a pack in someone else's name");
assert((await as(maire, () => one(`select follow_pack($1) n`, [pack]))).n === 2, "a member's pack can be followed in one tap");

// The usual limit (30 follows a minute) does not stop a big pack, but the bulk switch stays inside follow_pack.
const many = [];
for (let i = 0; i < 35; i++) many.push(await join(`m${i}@x.ci`, `membre_${i}`));
const big = (await as(ami, () => one(`insert into follow_packs (created_by, title) values ($1, 'Grand groupe') returning id`, [ami]))).id;
for (const [i, m] of many.entries()) await as(ami, () => sql(`insert into follow_pack_members (pack_id, profile_id, position) values ($1, $2, $3)`, [big, m, i]));
assert((await as(troll, () => one(`select follow_pack($1) n`, [big]))).n === 35, "a 35-person pack goes past the per-minute follow limit");
const lone = await join("lone@x.ci", "lone");
let blocked = false;
await as(troll, async () => { try { await sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [troll, lone]); } catch { blocked = true; } });
assert(blocked, "a plain follow right after is still rate-limited");

console.log(`conversation-controls: ${passed} checks passed`);
