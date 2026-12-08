// Checks for 0015_everyday.sql: alerts, reports, reminders, offers, prices, X-style
// blocking and mention suggestions. Every migration is applied to an in-process Postgres
// (PGlite), then members act as the browser could.
// Run: node tests/everyday.test.mjs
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
const MIGRATIONS = ["0001_schema", "0002_auth_email_log", "0003_control_center", "0004_notifications", "0005_owner_badge",
  "0006_dm_attachments", "0007_social_features", "0008_speed", "0009_office_mandates", "0010_office_accounts", "0011_commune_showcases"];
for (const m of MIGRATIONS) await db.exec(file(`migrations/${m}.sql`));
await db.exec(file("seed/ci_geo.sql"));
for (const m of ["0012_security", "0013_push_likes_reposts", "0014_dm_reactions_stickers", "0015_everyday", "0015_everyday"]) await db.exec(file(`migrations/${m}.sql`));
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

// Two communes of the same department, so members can vote in one or the other.
const geo = await one(`select c1.id a, c2.id b, c1.department_id dep, d.region_id reg from ci_communes c1 join ci_communes c2 on c2.department_id = c1.department_id and c2.id <> c1.id join ci_departments d on d.id = c1.department_id limit 1`);
const join = async (email, handle, name, commune) => {
  const meta = { app: "politique", handle, display_name: name, vote_region_id: String(geo.reg), vote_department_id: String(geo.dep), vote_commune_id: commune ? String(commune) : "" };
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, meta])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};
const awa = await join("awa@x.ci", "awa", "Awa Koné", geo.a);
const yao = await join("yao@x.ci", "yao", "Yao Kouassi", geo.b);
const modo = await join("modo@x.ci", "modo", "Modératrice Test", geo.a);
await sql(`update profiles set is_moderator = true where id = $1`, [modo]);
const notifs = async (uid, type) => Number((await one(`select count(*) n from notifications where user_id = $1 and type = $2`, [uid, type])).n);

// --- 1. Alerts --------------------------------------------------------------------------
await fails(() => as(awa, () => sql(`insert into commune_alerts (commune_id, kind, level, title, body, author_id) values ($1, 'eau', 'info', 'Coupure d''eau demain', '', $2)`, [geo.a, awa])), "a citizen publishing an alert");
await as(modo, () => sql(`insert into commune_alerts (commune_id, kind, level, title, body, author_id) values ($1, 'eau', 'vigilance', 'Coupure d''eau demain', 'De 8 h à 14 h', $2)`, [geo.a, modo]));
assert(await notifs(awa, "alert") === 1 && await notifs(yao, "alert") === 0, "a commune alert reaches the people who vote there, nobody else");
await as(modo, () => sql(`insert into commune_alerts (commune_id, kind, level, title, body, author_id) values (null, 'meteo', 'urgent', 'Fortes pluies sur le pays', '', $1)`, [modo]));
assert(await notifs(yao, "alert") === 1, "a national alert reaches everyone");
await as(yao, () => sql(`update commune_alerts set cancelled_at = now()`));
assert(Number((await one(`select count(*) n from commune_alerts where cancelled_at is not null`)).n) === 0, "only the author or moderators cancel an alert");

// --- 2. Reports in the idea box ------------------------------------------------------------
const rep = await as(awa, () => one(`insert into propositions (author_id, commune_id, kind, category, title, body, place) values ($1, $2, 'signalement', 'voirie', 'Nid-de-poule devant l''école', 'Très profond', 'Rue 12') returning id`, [awa, geo.a]));
await sql(`update propositions set status = 'etudiee' where id = $1`, [rep.id]);
assert(await notifs(awa, "report_update") === 1, "the author hears when the status of a report changes");
await fails(() => as(awa, () => sql(`insert into propositions (author_id, commune_id, kind, title, body) values ($1, $2, 'plainte', 'Titre assez long', 'x')`, [awa, geo.a])), "an unknown kind");

// --- 3. Document reminders -------------------------------------------------------------------
await as(awa, () => sql(`insert into document_reminders (user_id, doc_type, expires_on) values ($1, 'passeport', current_date + 20)`, [awa]));
await fails(() => as(yao, () => sql(`insert into document_reminders (user_id, doc_type, expires_on) values ($1, 'cni', current_date + 20)`, [awa])), "a reminder in someone else's name");
assert((await as(yao, () => sql(`select * from document_reminders`))).rows.length === 0, "reminders stay private");
assert((await one(`select send_document_reminders() n`)).n === 1 && (await one(`select send_document_reminders() n`)).n === 0, "one notice per step, not one per run");
assert(await notifs(awa, "reminder") === 1, "the owner is reminded 30 days before");
await sql(`update document_reminders set expires_on = current_date + 5`);
assert((await one(`select send_document_reminders() n`)).n === 1, "and again at 7 days");

// --- 4. Offers and prices ----------------------------------------------------------------------
await fails(() => as(awa, () => sql(`insert into opportunities (kind, title, organisation, description, url, author_id) values ('emploi', 'Caissière H/F', 'Supermarché', '', 'https://x.ci', $1)`, [awa])), "an unverified citizen posting a job");
await as(modo, () => sql(`insert into opportunities (kind, title, organisation, description, url, author_id) values ('concours', 'Concours ENA 2027', 'ENA', '', 'https://ena.ci', $1)`, [modo]));
await fails(() => as(awa, () => sql(`insert into price_notices (product, label, unit, price_fcfa, valid_from, source_label) values ('super', 'Super', 'litre', 1, current_date, 'moi')`)), "a citizen setting a fuel price");
assert(Number((await as(null, () => one(`select count(*) n from price_notices`))).n) > 0, "the seeded prices are public");

// --- 5. Blocking like X --------------------------------------------------------------------------
await as(awa, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [awa, yao]));
await as(yao, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [yao, awa]));
await as(yao, () => sql(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [yao, awa]));
assert(Number((await one(`select count(*) n from follows where (follower_id = $1 and followee_id = $2) or (follower_id = $2 and followee_id = $1)`, [awa, yao])).n) === 0, "a block ends follows both ways");
assert((await as(awa, () => one(`select block_state($1) s`, [yao]))).s === "blocked_me", "the blocked member sees they are blocked");
assert((await as(yao, () => one(`select block_state($1) s`, [awa]))).s === "i_blocked", "the blocker sees whom they blocked");
assert((await as(modo, () => one(`select block_state($1) s`, [awa]))).s === "none", "others see nothing");
await fails(() => as(awa, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [awa, yao])), "following someone who blocked you");

// --- 6. Mentions ----------------------------------------------------------------------------------
const sugg = async (uid, q) => (await as(uid, () => sql(`select handle from mention_suggestions($1, 8)`, [q]))).rows.map((r) => r.handle);
assert((await sugg(modo, "yao")).includes("yao") && (await sugg(modo, "Kouas")).includes("yao"), "anyone can be suggested, by handle or name");
assert(!(await sugg(awa, "yao")).includes("yao"), "not someone who blocked you");
assert(!(await sugg(yao, "awa")).includes("awa"), "nor someone you blocked");
await as(modo, () => sql(`insert into posts (author_id, text) values ($1, 'Merci @AWA et @yao')`, [modo]));
assert(await notifs(awa, "mention") === 1 && await notifs(yao, "mention") === 1, "mentions are case-insensitive and reach anyone who has not blocked the writer");
await as(awa, () => sql(`insert into posts (author_id, text) values ($1, 'Bonjour @yao')`, [awa]));
assert(await notifs(yao, "mention") === 1, "a blocked member's mention does not notify");

console.log(`everyday OK: ${passed} checks passed`);
await db.close();
