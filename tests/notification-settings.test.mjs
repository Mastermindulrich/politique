// Checks for 0029_notification_settings.sql: every new kind of notification reaches the right
// people once, and the database applies each member's choices (categories, communes, "only from
// accounts I follow", alert level, prices, kinds of jobs, quiet hours and pause exceptions).
//
// Run: node tests/notification-settings.test.mjs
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
  const id = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, { app: "politique", vote_region_id: "1", vote_department_id: "1", ...meta }])).id;
  await as(id, () => sql(`select join_politique()`));
  return id;
};

const COCODY = 4, YOPOUGON = 10;
const aya = await join("aya@x.ci", { handle: "aya_k", display_name: "Aya", vote_commune_id: String(COCODY) });
const yao = await join("yao@x.ci", { handle: "yao_k", display_name: "Yao", vote_commune_id: String(YOPOUGON) });
const awa = await join("awa@x.ci", { handle: "awa_t", display_name: "Awa", vote_commune_id: String(COCODY) });
const kof = await join("kof@x.ci", { handle: "kof_m", display_name: "Kofi", vote_commune_id: String(YOPOUGON) });
const count = async (uid, type) => Number((await one(`select count(*) n from notifications where user_id = $1 and type = $2`, [uid, type])).n);
const prefs = (uid, o) => sql(`insert into notification_prefs (user_id, options) values ($1, $2) on conflict (user_id) do update set options = excluded.options`, [uid, o]);

// Members write their own options through the API: any shape must be harmless.
await as(kof, () => sql(`insert into notification_prefs (user_id, options) values ($1, '{"communes": ["x", 4.5, 99999, ${COCODY}], "from": "nope", "prices_gas": "yes"}')`, [kof]));
assert(JSON.stringify((await one(`select member_communes($1) c`, [kof])).c) === JSON.stringify([COCODY, YOPOUGON]), "garbage communes ignored, real one kept");
await as(kof, () => fails(() => sql(`update notification_prefs set options = '[1,2]' where user_id = $1`, [kof]), "options must be an object"));
await as(kof, () => fails(() => sql(`select member_communes($1)`, [kof]), "members cannot call member_communes"));

// Pharmacies: one notification for the week, to members of that commune (and Kofi, who added Cocody).
await sql(`insert into pharmacies_garde (commune_id, zone, name, starts_on, ends_on, source_label)
  select ${COCODY}, 'COCODY', 'Pharmacie ' || g, current_date, current_date + 6, 'test' from generate_series(1, 3) g
  union all select ${YOPOUGON}, 'YOPOUGON', 'Pharmacie Y', current_date, current_date + 6, 'test'`);
for (const u of [aya, awa, yao, kof]) assert((await count(u, "pharmacy")) === 1, "one pharmacy notification each");
const kofRef = await one(`select p.commune_id from notifications n join pharmacies_garde p on p.id = n.ref_id where n.user_id = $1 and n.type = 'pharmacy'`, [kof]);
assert(kofRef.commune_id === YOPOUGON, "the voting commune comes first");
await sql(`insert into pharmacies_garde (commune_id, zone, name, starts_on, ends_on, source_label) values (${COCODY}, 'COCODY', 'Encore', current_date, current_date + 6, 'test')`);
assert((await count(aya, "pharmacy")) === 1, "a second batch the same week does not ring again");

// Prices: unchanged month = silence by default; "always" hears it; a change reaches everyone who wants that product.
await prefs(awa, { prices_always: true });
await prefs(yao, { prices_fuel: false });
const month = (await one(`select to_char(date_trunc('month', current_date), 'YYYY-MM-DD') m`)).m;
await sql(`delete from price_notices where valid_from >= $1::date`, [month]);
await sql(`insert into price_notices (product, label, unit, price_fcfa, valid_from, source_label) values ('super', 'Super', 'litre', 905, $1::date - interval '1 month', 'test') on conflict do nothing`, [month]);
await sql(`delete from notifications where type = 'price'`);
await sql(`update price_notices set price_fcfa = 905 where product = 'super' and valid_from = ($1::date - interval '1 month')::date`, [month]);
await sql(`insert into price_notices (product, label, unit, price_fcfa, valid_from, source_label) values ('super', 'Super', 'litre', 905, $1, 'test')`, [month]);
assert((await count(aya, "price")) === 0 && (await count(awa, "price")) === 1, "unchanged: only 'always' members hear it");
await sql(`delete from notifications where type = 'price'`);
await sql(`insert into price_notices (product, label, unit, price_fcfa, valid_from, source_label) values ('gasoil', 'Gasoil', 'litre', 700, $1, 'test')`, [month]);
assert((await count(aya, "price")) === 1, "a new or changed price reaches members");
assert((await count(yao, "price")) === 0, "fuel switched off: no fuel price");
await sql(`insert into price_notices (product, label, unit, price_fcfa, valid_from, source_label) values ('butane_6', 'Gaz', 'bouteille', 2100, $1, 'test')`, [month]);
assert((await count(yao, "price")) === 1, "gas still on for Yao");
assert((await count(aya, "price")) === 1, "one price notification per batch");

// Jobs: offers posted by a member (here Kofi) reach that commune, national ones reach those who
// want them, by kind. Offers indexed from job boards (no author) never notify (0030).
await prefs(yao, { prices_fuel: false, jobs_national: false });
await prefs(aya, { jobs_kinds: ["concours"] });
await sql(`insert into opportunities (kind, title, organisation, commune_id) values ('emploi', 'Offre importée', 'Site d''emploi', ${YOPOUGON})`);
assert((await count(yao, "opportunity")) === 0, "imported offer: nobody is notified");
await sql(`insert into opportunities (kind, title, organisation, commune_id, author_id) values ('emploi', 'Agent de mairie', 'Mairie de Yopougon', ${YOPOUGON}, $1)`, [kof]);
assert((await count(yao, "opportunity")) === 1 && (await count(awa, "opportunity")) === 0, "commune job: only that commune");
await sql(`insert into opportunities (kind, title, organisation, author_id) values ('emploi', 'Comptable', 'Ministère', $1)`, [kof]);
assert((await count(awa, "opportunity")) === 1 && (await count(yao, "opportunity")) === 1 && (await count(aya, "opportunity")) === 0, "national job: national on, kind chosen");
await sql(`insert into opportunities (kind, title, organisation, author_id) values ('concours', 'Concours ENA', 'Fonction publique', $1)`, [kof]);
assert((await count(aya, "opportunity")) === 1, "Aya hears about exams");

// Alerts: my communes, and only the important ones if that is my choice.
await prefs(awa, { prices_always: true, alerts_level: "important" });
await sql(`insert into commune_alerts (commune_id, kind, level, title) values (${COCODY}, 'eau', 'info', 'Coupure d''eau mardi')`);
assert((await count(aya, "alert")) === 1 && (await count(awa, "alert")) === 0 && (await count(yao, "alert")) === 0 && (await count(kof, "alert")) === 1, "info alert: Cocody members who want all, plus Kofi's added commune");
await sql(`insert into commune_alerts (commune_id, kind, level, title) values (${COCODY}, 'inondation', 'urgent', 'Inondation Riviera')`);
assert((await count(awa, "alert")) === 1, "urgent alert reaches 'important only'");

// "Only from accounts I follow".
const post = (await as(aya, () => one(`insert into posts (author_id, kind, text, lang) values ($1, 'post', 'Bonjour Cocody', 'fr') returning id`, [aya]))).id;
await prefs(aya, { from: { likes: "following" } });
await as(yao, () => sql(`insert into likes (user_id, post_id) values ($1, $2)`, [yao, post]));
assert((await count(aya, "like")) === 0, "a like from someone Aya does not follow is dropped");
await as(aya, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [aya, awa]));
await as(awa, () => sql(`insert into likes (user_id, post_id) values ($1, $2)`, [awa, post]));
assert((await count(aya, "like")) === 1, "a like from someone Aya follows gets through");

// Officials hear the questions and ideas addressed to them.
const off = (await one(`insert into officials (full_name, mandate, commune_id, profile_id) values ('Maire de Cocody', 'maire', ${COCODY}, $1) returning id`, [kof])).id;
await as(aya, () => sql(`insert into interpellations (author_id, official_id, title) values ($1, $2, 'Quand la route sera-t-elle refaite ?')`, [aya, off]));
assert((await count(kof, "interpellation_new")) === 1, "the official is told about a new public question");
await as(aya, () => sql(`insert into propositions (author_id, commune_id, title, body) values ($1, ${COCODY}, 'Un parc pour enfants', 'À Riviera')`, [aya]));
assert((await count(kof, "proposition_new")) === 1, "the commune's officials hear about a new idea");
assert(Number((await one(`select count(*) n from notifications where type in ('interpellation_new', 'proposition_new') and user_id = $1`, [aya])).n) === 0, "the author is not told about their own question");

// An online surgery reaches the host's followers and the commune's voters.
await as(yao, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [yao, kof]));
await sql(`insert into permanences (official_id, host_id, title, starts_at, ends_at) values ($1, $2, 'Budget communal', now() + interval '1 day', now() + interval '1 day 1 hour')`, [off, kof]);
assert((await count(yao, "permanence")) === 1 && (await count(awa, "permanence")) === 1 && (await count(kof, "permanence")) === 0, "followers and Cocody voters told, not the host");

// A context note shown under Aya's post: Aya and Awa (who liked it) are told, without an actor.
const note = (await one(`insert into context_notes (post_id, author_id, classification, text, source_url) values ($1, $2, 'manque_contexte', 'Il manque la date de la décision.', 'https://example.ci') returning id`, [post, yao])).id;
await sql(`update context_notes set status = 'utile' where id = $1`, [note]);
assert((await count(aya, "context_note")) === 1 && (await count(awa, "context_note")) === 1 && (await count(yao, "context_note")) === 0, "post author and likers told, not the note's author");
assert((await one(`select count(*) n from notifications where type = 'context_note' and actor_id is not null`)).n == 0, "notes stay anonymous");

// A reaction to my message: a push, no badge, once.
const conv = (await one(`insert into conversations (is_group) values (false) returning id`)).id;
await sql(`insert into conversation_members (conversation_id, user_id) values ($1, $2), ($1, $3)`, [conv, aya, awa]);
const msg = (await one(`insert into messages (conversation_id, sender_id, text) values ($1, $2, 'On se voit demain ?') returning id`, [conv, aya])).id;
await sql(`insert into message_reactions (message_id, user_id, conversation_id, emoji) values ($1, $2, $3, '👍')`, [msg, awa, conv]);
await sql(`update message_reactions set emoji = '❤️' where message_id = $1 and user_id = $2`, [msg, awa]);
const rx = (await sql(`select read_at from notifications where user_id = $1 and type = 'message_reaction'`, [aya])).rows;
assert(rx.length === 1 && rx[0].read_at !== null, "one reaction notification, already read (no badge)");

// Quiet hours and pause: push held, with the member's exceptions.
const ok = async (uid, type, actor = null, ref = null) => (await one(`select notif_push_ok($1, $2::notification_type, $3, $4) ok`, [uid, type, actor, ref])).ok;
assert(await ok(aya, "reply", awa), "push goes out by default");
await sql(`update notification_prefs set paused_until = now() + interval '1 hour' where user_id = $1`, [aya]);
assert(!(await ok(aya, "reply", awa)), "paused: no push");
assert(await ok(aya, "verification"), "account notices always go out");
await sql(`update notification_prefs set paused_until = now() - interval '1 minute', quiet_start = (extract(hour from now())::int), quiet_end = ((extract(hour from now())::int + 1) % 24) where user_id = $1`, [aya]);
assert(!(await ok(aya, "message", awa)), "quiet hours hold messages by default");
await sql(`update notification_prefs set options = options || '{"quiet_allow": {"following_messages": true}}' where user_id = $1`, [aya]);
assert(await ok(aya, "message", awa), "messages from someone I follow get through when allowed");
assert(!(await ok(aya, "message", yao)), "but not from someone I don't follow");
const urgent = (await one(`select id from commune_alerts where level = 'urgent' limit 1`)).id;
assert(await ok(aya, "alert", null, urgent), "urgent alerts get through by default");
await sql(`update notification_prefs set push = '{"replies": false}' where user_id = $1`, [aya]);
assert(!(await ok(aya, "reply", awa)) && (await one(`select notif_wanted($1, 'reply', false) w`, [aya])).w, "push off, list still on");

// Categories of the new types.
for (const [t, c] of [["pharmacy", "pharmacies"], ["price", "prices"], ["opportunity", "jobs"], ["permanence", "official_posts"], ["message_reaction", "messages"], ["context_note", "civic"]]) {
  assert((await one(`select notif_category($1::notification_type) c`, [t])).c === c, `${t} is in ${c}`);
}

console.log(`notification settings: ${passed} checks passed`);
