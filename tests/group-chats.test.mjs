// Checks for 0032_group_chats.sql: admins, adding and removing, group info and settings, system
// lines, mentions through a mute, timed mute, leaving, and the conversations an account deletion
// empties (the "New group" Ulrich saw on 8 December).
//
// Run: node tests/group-chats.test.mjs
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

const awa = await join("awa@x.ci", { handle: "awa", display_name: "Awa Koné" });
const yao = await join("yao@x.ci", { handle: "yao", display_name: "Yao Kouassi" });
const aya = await join("aya@x.ci", { handle: "aya", display_name: "Aya Bamba" });
const kof = await join("kof@x.ci", { handle: "kof", display_name: "Kofi Diallo" });
const zie = await join("zie@x.ci", { handle: "zie", display_name: "Ziè Traoré" });
const role = async (cid, uid) => (await one(`select role from conversation_members where conversation_id = $1 and user_id = $2`, [cid, uid]))?.role ?? null;
const lines = async (cid) => (await sql(`select meta from messages where conversation_id = $1 and kind = 'system' order by created_at, id`, [cid])).rows.map((r) => r.meta);
const notes = async (uid, cid) => Number((await one(`select count(*) n from notifications where user_id = $1 and ref_id = $2 and type = 'message'`, [uid, cid])).n);

// --- Creating -----------------------------------------------------------------------------
const g = (await as(awa, () => one(`select create_group('Les voisins', $1) id`, [[yao, aya]]))).id;
assert((await role(g, awa)) === "admin", "the creator is admin");
assert((await role(g, yao)) === "member", "the others are members");
let l = await lines(g);
assert(l.length === 1 && l[0].e === "created" && l[0].v === "Les voisins", "the group opens on 'created'");
assert((await notes(yao, g)) === 1 && (await notes(aya, g)) === 1 && (await notes(awa, g)) === 0, "the people added at creation are told, not the creator");

// --- System lines only from the functions ---------------------------------------------------
await fails(() => as(yao, () => sql(`insert into messages (conversation_id, sender_id, kind, meta) values ($1, $2, 'system', '{"e":"admin"}')`, [g, yao])), "a member writing a system line");
await fails(() => as(yao, () => sql(`insert into messages (conversation_id, sender_id, text, meta) values ($1, $2, 'x', '{"e":"admin"}')`, [g, yao])), "a member writing meta");
await fails(() => as(yao, () => sql(`select group_event($1, $2, 'admin', '{}')`, [g, yao])), "a member calling group_event");

// --- Adding -------------------------------------------------------------------------------
assert((await as(yao, () => one(`select add_group_members($1, $2) n`, [g, [kof]]))).n === 1, "a member adds someone (everyone may by default)");
l = await lines(g);
assert(l.at(-1).e === "added" && l.at(-1).n[0] === "Kofi Diallo", "'added' names the newcomer");
assert((await notes(kof, g)) === 1 && (await notes(aya, g)) === 1, "only the newcomer is told");
assert((await as(yao, () => one(`select add_group_members($1, $2) n`, [g, [kof]]))).n === 0, "adding someone already there does nothing");
await fails(() => as(zie, () => sql(`select add_group_members($1, $2)`, [g, [zie]])), "an outsider adding themselves");

// --- Admin settings -----------------------------------------------------------------------
await fails(() => as(yao, () => sql(`select set_group_settings($1, true, true, true)`, [g])), "a member changing the settings");
await as(awa, () => sql(`select set_group_settings($1, null, null, true)`, [g]));
await fails(() => as(yao, () => sql(`select add_group_members($1, $2)`, [g, [zie]])), "a member adding once only admins may");
await as(awa, () => sql(`select set_group_settings($1, true, true, null)`, [g]));
await fails(() => as(yao, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Bonjour')`, [g, yao])), "a member writing when only admins send");
await as(awa, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Réunion samedi')`, [g, awa]));
await fails(() => as(yao, () => sql(`select update_group_info($1, 'title', 'Nouveau nom')`, [g])), "a member renaming when only admins edit");
await as(awa, () => sql(`select set_group_settings($1, false, false, false)`, [g]));
await as(yao, () => sql(`select update_group_info($1, 'title', 'Quartier Cocody')`, [g]));
assert((await one(`select title from conversations where id = $1`, [g])).title === "Quartier Cocody", "a member renames when everyone may");
await as(yao, () => sql(`select update_group_info($1, 'description', 'Les infos du quartier')`, [g]));
await fails(() => as(yao, () => sql(`select update_group_info($1, 'photo', $2)`, [g, `${g}/${awa}/x.webp`])), "a photo from someone else's folder");
await as(yao, () => sql(`select update_group_info($1, 'photo', $2)`, [g, `${g}/${yao}/group-1.webp`]));
l = await lines(g);
assert(["title", "description", "photo"].every((e) => l.some((x) => x.e === e)), "each change has its line");

// --- Admins and removing ------------------------------------------------------------------
await fails(() => as(yao, () => sql(`select remove_group_member($1, $2)`, [g, aya])), "a member removing someone");
await as(awa, () => sql(`select set_group_admin($1, $2, true)`, [g, yao]));
assert((await role(g, yao)) === "admin", "an admin names another");
await fails(() => as(yao, () => sql(`select remove_group_member($1, $2)`, [g, awa])), "removing the group's creator");
await as(yao, () => sql(`select remove_group_member($1, $2)`, [g, aya]));
const leftAt = async (cid, uid) => (await one(`select left_at from conversation_members where conversation_id = $1 and user_id = $2`, [cid, uid]))?.left_at ?? null;
assert((await leftAt(g, aya)) !== null && (await lines(g)).at(-1).e === "removed", "an admin removes a member, with a line");
const ayaNotes = await notes(aya, g);
await fails(() => as(aya, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Hé')`, [g, aya])), "someone removed writing");

// --- Mentions and timed mute --------------------------------------------------------------
await as(kof, () => sql(`update conversation_members set muted = true where conversation_id = $1 and user_id = $2`, [g, kof]));
let before = await notes(kof, g);
await as(awa, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Tout le monde ?')`, [g, awa]));
assert((await notes(kof, g)) === before, "muted: no notification");
await as(awa, () => sql(`insert into messages (conversation_id, sender_id, text, mentions) values ($1, $2, '@kof tu viens ?', $3)`, [g, awa, [kof]]));
assert((await notes(kof, g)) === before + 1, "muted but mentioned: notified");
await as(kof, () => sql(`update conversation_members set muted_until = now() - interval '1 minute' where conversation_id = $1 and user_id = $2`, [g, kof]));
before = await notes(kof, g);
await as(awa, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Et maintenant ?')`, [g, awa]));
assert((await notes(kof, g)) === before + 1, "a mute whose time is up no longer counts");

// --- Reading from joining until leaving (0033) --------------------------------------------
const seen = async (uid, cid) => (await as(uid, () => sql(`select text, kind, meta from messages where conversation_id = $1 order by created_at, id`, [cid]))).rows;
const ayaSees = await seen(aya, g);
assert(ayaSees.some((m) => m.text === "Réunion samedi"), "someone removed still reads what came before");
assert(ayaSees.at(-1).kind === "system" && ayaSees.at(-1).meta.e === "removed", "down to the line that says they were removed");
assert(!ayaSees.some((m) => m.text === "Tout le monde ?"), "but nothing written after");
assert(await as(aya, () => one(`select title from conversations where id = $1`, [g])), "the group stays in their list");
assert((await notes(aya, g)) === ayaNotes, "and they were not notified of what followed");
const ayaRow = await one(`select cm.last_read_at, c.last_message_at from conversation_members cm join conversations c on c.id = cm.conversation_id where cm.conversation_id = $1 and cm.user_id = $2`, [g, aya]);
assert(String(ayaRow.last_read_at) === String(ayaRow.last_message_at), "nothing after they left counts as unread");
const firstMsg = (await one(`select id from messages where conversation_id = $1 and text = 'Réunion samedi'`, [g])).id;
await fails(() => as(aya, () => sql(`select set_message_reaction($1, '👍')`, [firstMsg])), "someone removed reacting");
await fails(() => as(aya, () => sql(`select update_group_info($1, 'title', 'X')`, [g])), "someone removed renaming");
await as(aya, () => sql(`select delete_message($1, false)`, [firstMsg]));
assert(!(await seen(aya, g)).some((m) => m.text === "Réunion samedi"), "someone removed can still delete a message for themselves");
// Kofi joined after "Réunion samedi": he reads from the moment he was added.
const kofSees = await seen(kof, g);
assert(kofSees[0].kind === "system" && kofSees[0].meta.e === "added", "someone added reads from the line that adds them");
assert(!kofSees.some((m) => m.meta?.e === "created"), "and nothing from before");
// Added back: reads again from now on, and is a member again.
await as(awa, () => sql(`select add_group_members($1, $2)`, [g, [aya]]));
assert((await leftAt(g, aya)) === null, "someone added back is a member again");
await as(aya, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Me revoilà')`, [g, aya]));
assert(!(await seen(aya, g)).some((m) => m.text === "Et maintenant ?"), "and does not read what was said while away");

// --- Leaving: someone stays in charge, the group stays read only, then goes ------------------
await as(awa, () => sql(`select leave_conversation($1)`, [g]));
await as(yao, () => sql(`select leave_conversation($1)`, [g]));
assert((await role(g, kof)) === "admin" || (await role(g, aya)) === "admin", "the last admin leaving hands the group on");
assert((await lines(g)).at(-1).e === "left", "leaving has its line");
assert((await seen(awa, g)).some((m) => m.text === "Me revoilà"), "someone who left reads up to the moment they left");
await as(kof, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Plus que nous')`, [g, kof]));
assert(!(await seen(awa, g)).some((m) => m.text === "Plus que nous"), "and nothing after");
await fails(() => as(awa, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Hé')`, [g, awa])), "someone who left writing");
await fails(() => as(awa, () => sql(`select add_group_members($1, $2)`, [g, [awa]])), "someone who left adding themselves back");
await fails(() => as(kof, () => sql(`select forget_conversation($1)`, [g])), "a member deleting the group without leaving");
await as(awa, () => sql(`select forget_conversation($1)`, [g]));
assert(!(await as(awa, () => one(`select 1 x from conversations where id = $1`, [g]))), "someone who left deletes it from their list");
await as(kof, () => sql(`select leave_conversation($1)`, [g]));
await as(aya, () => sql(`select leave_conversation($1)`, [g]));
assert(await one(`select 1 x from conversations where id = $1`, [g]), "a group everyone left stays for those who still read it");
for (const u of [yao, kof, aya]) await as(u, () => sql(`select forget_conversation($1)`, [g]));
assert(!(await one(`select 1 x from conversations where id = $1`, [g])), "and goes once nobody keeps it");

// --- Account deletion (Ulrich's "New group") ----------------------------------------------
const dm1 = (await as(zie, () => one(`select get_or_create_dm($1) id`, [awa]))).id;
await as(zie, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Salut')`, [dm1, zie]));
const dm2 = (await as(zie, () => one(`select get_or_create_dm($1) id`, [yao]))).id;
await as(zie, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Salut')`, [dm2, zie]));
await as(yao, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'Bonsoir')`, [dm2, yao]));
// As deleteAccount does: detach_member, then the profile goes.
await sql(`update conversations set created_by = null where created_by = $1`, [zie]);
await sql(`delete from profiles where id = $1`, [zie]);
assert(!(await one(`select 1 x from conversations where id = $1`, [dm1])), "a conversation the deleted account emptied goes away");
assert(await one(`select 1 x from conversations where id = $1`, [dm2]), "one where the other person still has messages stays");
const left = await one(`select c.last_message_at, (select max(created_at) from messages where conversation_id = c.id) m from conversations c where id = $1`, [dm2]);
assert(String(left.last_message_at) === String(left.m), "and is dated by what is left");

console.log(`group-chats: ${passed} checks passed`);
