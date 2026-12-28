// Checks for 0034_office_teams.sql: office account teams the X way (collaborateurs acting with
// their own login), what they may and may not touch, the team log, and the handover that
// archives the previous holder's posts.
//
// Run: node tests/office-teams.test.mjs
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
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
  create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid, provider text);
  create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create or replace function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), auth.jwt() ->> 'sub')::uuid $$;
  create or replace function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  create or replace function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
  create publication supabase_realtime;
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create role authenticator nologin;
`);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) await db.exec(readFileSync(new URL(f, dir), "utf8"));
await db.exec(readFileSync(new URL("../supabase/seed/ci_geo.sql", import.meta.url), "utf8"));
await db.exec(`set search_path = politique, public;
  grant usage on schema auth, storage to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;`);

let passed = 0;
const assert = (c, m) => { if (!c) throw new Error("ASSERT: " + m); passed++; };
const one = async (s, p) => (await sql(s, p)).rows[0];
const clear = `reset role; select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false), set_config('request.headers', '', false)`;

/** A request the way PostgREST makes it: the member's own token, and the office header if any. */
const as = async (uid, fn, act = null) => {
  await db.exec(clear);
  // One transaction per request, as PostgREST does: the hook's settings last until its end.
  await db.exec("begin");
  await sql(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: "authenticated", sub: uid, email: "me@x.ci" })]);
  if (act) {
    await sql(`select set_config('request.headers', $1, false)`, [JSON.stringify({ "x-pq-act": act })]);
    try { await sql(`select politique.pre_request()`); } catch (e) { await db.exec("rollback"); await db.exec(clear); throw e; }
  }
  await db.exec(`set role authenticated`);
  let ok = false;
  try { const r = await fn(); ok = true; return r; } finally { await db.exec(ok ? "commit" : "rollback"); await db.exec(clear); }
};
const fails = async (fn, m, re) => {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  assert(err, "should be refused: " + m);
  if (re) assert(re.test(err.message), `${m}: unexpected error ${err.message}`);
};
const join = async (email, meta) => {
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", birth_date: "1990-01-01", vote_region_id: "1", vote_department_id: "1", ...meta }])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};

const office = await join("mairie.boundiali@x.ci", { handle: "mairie_boundiali", display_name: "Mairie de Boundiali" });
const mayor = await join("maire@x.ci", { handle: "maire", display_name: "Maire Personnel" });
const awa = await join("awa@x.ci", { handle: "awa", display_name: "Awa Koné" });
const yao = await join("yao@x.ci", { handle: "yao", display_name: "Yao Kouassi" });
const zie = await join("zie@x.ci", { handle: "zie", display_name: "Ziè Traoré" });
const admin = await join("admin@x.ci", { handle: "admin_site", display_name: "Admin Site" });
await sql(`update profiles set is_admin = true where id = $1`, [admin]);

const commune = (await one(`select id from ci_communes order by id limit 1`)).id;
const oid = (await one(`insert into officials (full_name, mandate, title, commune_id, profile_id, personal_profile_id, claimed_at)
  values ('Ancien Maire', 'maire', 'Maire de Test', $1, $2, $3, now() - interval '400 days') returning id`, [commune, office, mayor])).id;

// --- The hook ------------------------------------------------------------------------------
const hook = await one(`select array_to_string(rolconfig, ',') c from pg_roles where rolname = 'authenticator'`);
assert(/pgrst\.db_pre_request=politique\.pre_request/.test(hook.c), "PostgREST runs politique.pre_request");
// Without the header nothing changes.
assert((await as(awa, () => one(`select auth.uid() u, real_uid() r, acting_by() b`))).u === awa, "no header: the member is themself");

// --- Inviting --------------------------------------------------------------------------------
await fails(() => as(awa, () => sql(`select invite_office_member($1, 'yao')`, [oid])), "a stranger invites");
await fails(() => as(awa, () => sql(`select 1`), oid), "acting before being on the team", /office_access_revoked/);
await as(office, () => sql(`select invite_office_member($1, '@awa', 'admin')`, [oid]));
await as(mayor, () => sql(`select invite_office_member($1, 'yao')`, [oid]));
await fails(() => as(office, () => sql(`select invite_office_member($1, 'yao')`, [oid])), "inviting twice", /already_invited/);
await fails(() => as(office, () => sql(`select invite_office_member($1, 'maire')`, [oid])), "inviting the holder", /already_holder/);
await fails(() => as(office, () => sql(`select invite_office_member($1, 'personne')`, [oid])), "unknown handle", /member_not_found/);
assert((await one(`select count(*)::int n from notifications where user_id = $1 and type = 'office_team' and ref_id = $2`, [awa, oid])).n === 1, "the invitee is notified");
await fails(() => as(awa, () => sql(`select 1`), oid), "acting with an invitation not accepted yet", /office_access_revoked/);
const pending = await as(awa, () => sql(`select * from my_offices()`));
assert(pending.rows.length === 1 && pending.rows[0].accepted === false && pending.rows[0].role === "admin", "the invitation shows as pending");
await as(awa, () => sql(`select answer_office_invite($1, true)`, [oid]));
await as(yao, () => sql(`select answer_office_invite($1, true)`, [oid]));
await fails(() => as(zie, () => sql(`select answer_office_invite($1, true)`, [oid])), "accepting an invitation one never got", /no_invite/);
const mayorOffices = await as(mayor, () => sql(`select * from my_offices()`));
assert(mayorOffices.rows.length === 1 && mayorOffices.rows[0].role === "titulaire", "the holder's personal account works for the office by right");

// --- Acting as the office --------------------------------------------------------------------
const who = await as(yao, () => one(`select auth.uid() u, real_uid() r, acting_by() b, acting_role() role`), oid);
assert(who.u === office && who.r === yao && who.b === yao && who.role === "contributeur", "a contributor's requests run as the office");
const post = await as(yao, () => one(`insert into posts (author_id, text) values ($1, 'Réunion publique samedi') returning id, author_id`, [office]), oid);
assert(post.author_id === office, "the post is the office's");
const log = await one(`select actor_id, action from office_log where official_id = $1 and ref_id = $2`, [oid, post.id]);
assert(log && log.actor_id === yao && log.action === "posts:insert", "the team log says who published it");
// A like moves a counter on someone else's post: not "edited a post" in the log.
const theirs = await as(zie, () => one(`insert into posts (author_id, text) values ($1, 'Question au maire') returning id`, [zie]));
await as(yao, () => sql(`insert into likes (user_id, post_id) values ($1, $2)`, [office, theirs.id]), oid);
assert((await one(`select count(*)::int n from office_log where official_id = $1 and action = 'posts:update'`, [oid])).n === 0, "a like is not logged as an edit");
await as(yao, () => sql(`select edit_post($1, 'Réunion publique samedi à 10 h')`, [post.id]), oid);
assert((await one(`select count(*)::int n from office_log where official_id = $1 and action = 'posts:update' and ref_id = $2`, [oid, post.id])).n === 1, "a real edit is logged");
await as(yao, () => sql(`insert into commune_showcases (commune_id, message, updated_by) values ($1, 'Bienvenue', $2)`, [commune, office]), oid);
assert((await one(`select message from commune_showcases where commune_id = $1`, [commune])).message === "Bienvenue", "a contributor edits the town hall's word");
await fails(() => as(zie, () => sql(`insert into commune_showcases (commune_id, message, updated_by) values ($1, 'x', $2) on conflict (commune_id) do update set message = 'x'`, [commune, zie])), "an ordinary member edits the town hall's word");

// What stays with the office's own login.
await fails(() => as(yao, () => sql(`update profiles set bio = 'changed' where id = $1`, [office]), oid), "a contributor edits the office's profile", /office_profile_locked/);
await as(awa, () => sql(`update profiles set bio = 'Compte officiel' where id = $1`, [office]), oid);
assert((await one(`select bio from profiles where id = $1`, [office])).bio === "Compte officiel", "an admin edits the office's bio");
await fails(() => as(awa, () => sql(`update profiles set handle = 'volee' where id = $1`, [office]), oid), "an admin changes the office's handle", /office_profile_locked/);
await fails(() => as(awa, () => sql(`update profiles set lang = 'en' where id = $1`, [office]), oid), "an admin changes the office's settings", /office_profile_locked/);
const before = (await one(`select vote_commune_id from private_profiles where user_id = $1`, [office])).vote_commune_id;
await as(awa, () => sql(`update private_profiles set vote_commune_id = 2 where user_id = $1`, [office]), oid);
assert((await one(`select vote_commune_id from private_profiles where user_id = $1`, [office])).vote_commune_id === before, "the office's voting place is out of reach");
await as(awa, () => sql(`select save_push_subscription('https://fcm.googleapis.com/x/1', 'k', 'a')`), oid);
assert((await one(`select count(*)::int n from push_subscriptions where user_id = $1`, [office])).n === 0, "a member's phone never starts receiving the office's notifications");
await fails(() => as(yao, () => sql(`select invite_office_member($1, 'zie')`, [oid]), oid), "a contributor invites (acting)");
await fails(() => as(yao, () => sql(`select invite_office_member($1, 'zie')`, [oid])), "a contributor invites (own account)");
await fails(() => as(yao, () => sql(`select set_office_member_role($1, $2, 'admin')`, [oid, yao]), oid), "a contributor promotes themself while acting");
await as(awa, () => sql(`select invite_office_member($1, 'zie')`, [oid]), oid);
assert((await one(`select invited_by from office_members where official_id = $1 and profile_id = $2`, [oid, zie])).invited_by === awa, "invitations record the real member");

// The team: insiders see it, others don't.
const team = await as(yao, () => sql(`select * from office_team($1)`, [oid]));
assert(team.rows.length === 4, "a member sees the whole team (holder, 2 members, 1 invitation)");
assert((await as(zie, () => sql(`select * from office_team($1)`, [oid]))).rows.length === 0, "an invitee does not see the team yet");
assert((await as(yao, () => sql(`select * from office_activity($1)`, [oid]))).rows.length > 0, "members read the team log");
assert((await as(zie, () => sql(`select * from office_log`))).rows.length === 0, "outsiders read no log");

// Removal takes effect on the very next request.
await as(office, () => sql(`select remove_office_member($1, $2)`, [oid, yao]));
await fails(() => as(yao, () => sql(`select 1`), oid), "acting after removal", /office_access_revoked/);
// Leaving.
await as(zie, () => sql(`select answer_office_invite($1, false)`, [oid]));
assert(!(await one(`select 1 x from office_members where official_id = $1 and profile_id = $2`, [oid, zie])), "a declined invitation is gone");

// Never an account with powers over the site, never a suspended member, never a forged claim.
await sql(`update profiles set suspended_until = now() + interval '1 day' where id = $1`, [awa]);
await fails(() => as(awa, () => sql(`select 1`), oid), "a suspended member acts", /office_access_revoked/);
await sql(`update profiles set suspended_until = null where id = $1`, [awa]);
await fails(() => as(awa, () => sql(`select 1`), "not-a-uuid"), "a malformed header", /office_access_denied/);

// --- Handover --------------------------------------------------------------------------------
await sql(`insert into auth.sessions (user_id) values ($1), ($1)`, [office]);
await sql(`insert into auth.identities (user_id, provider) values ($1, 'email'), ($1, 'google'), ($1, 'phone')`, [office]);
await sql(`update auth.users set phone = '2250700000000' where id = $1`, [office]);
await as(office, () => sql(`insert into posts (author_id, text) values ($1, 'Bilan du mandat')`, [office]));
await fails(() => as(awa, () => sql(`select handover_office($1, 'Nouveau Maire')`, [oid]), oid), "a team member hands the office over");
await fails(() => as(office, () => sql(`select handover_office($1, 'Nouveau Maire')`, [oid])), "the office hands itself over");
const term = (await as(admin, () => one(`select handover_office($1, 'Nouveau Maire') t`, [oid]))).t;
const t = await one(`select * from office_terms where id = $1`, [term]);
assert(t.holder_name === "Ancien Maire" && t.posts_count === 2 && t.profile_id === office, "the previous term is recorded with its posts");
assert((await one(`select count(*)::int n from posts where author_id = $1 and office_term_id is null`, [office])).n === 0, "the office's profile starts empty");
assert((await as(zie, () => sql(`select * from office_term_posts($1)`, [term]))).rows.length === 2, "the archive stays public");
const o = await one(`select full_name, personal_profile_id from officials where id = $1`, [oid]);
assert(o.full_name === "Nouveau Maire" && o.personal_profile_id === null, "the new holder is named, the old personal link is cleared");
assert((await one(`select count(*)::int n from office_members where official_id = $1`, [oid])).n === 0, "the team is cleared");
assert((await one(`select count(*)::int n from auth.sessions where user_id = $1`, [office])).n === 0, "every device is signed out of the office");
assert((await one(`select count(*)::int n from auth.identities where user_id = $1`, [office])).n === 1, "only the e-mail login is left");
assert((await one(`select phone from auth.users where id = $1`, [office])).phone === null, "the previous holder's phone no longer opens the office");
await fails(() => as(mayor, () => sql(`select 1`), oid), "the previous holder's personal account acts after handover", /office_access_revoked/);

console.log(`office teams: ${passed} checks passed`);
