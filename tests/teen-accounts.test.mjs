// Checks for 0036_teen_accounts.sql: 16 and over, the birth date typed once, protected posts and
// follow requests, who can write, sensitive photos, and what stays for adults.
//
// Run: node tests/teen-accounts.test.mjs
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

const born = (years, days = 0) => new Date(Date.UTC(new Date().getUTCFullYear() - years, new Date().getUTCMonth(), new Date().getUTCDate() + days)).toISOString().slice(0, 10);
const adult = "1990-01-01";
const awa = await join("awa@x.ci", { handle: "awa", display_name: "Awa Koné", birth_date: adult });
const yao = await join("yao@x.ci", { handle: "yao", display_name: "Yao Kouassi", birth_date: adult });
const mod = await join("mod@x.ci", { handle: "moderatrice", display_name: "Mariam Touré", birth_date: adult });
const aya = await join("aya@x.ci", { handle: "aya", display_name: "Aya Bamba", birth_date: born(16), is_registered_voter: true });
await sql(`update profiles set is_moderator = true where id = $1`, [mod]);
const priv = (id) => one(`select birth_date::text, needs_birth_date, minor_declared, underage, dm_policy, is_registered_voter from private_profiles where user_id = $1`, [id]);
const prof = (id) => one(`select protected, suspended_until from profiles where id = $1`, [id]);
const teen = async (id) => (await one(`select is_teen($1) t`, [id])).t;
const post = async (id, text, extra = {}) => (await as(id, () => one(`insert into posts (author_id, text, media, sensitive, kind, quoted_id) values ($1, $2, $3, $4, $5, $6) returning id, visibility, by_protection`,
  [id, text, JSON.stringify(extra.media ?? []), extra.sensitive ?? false, extra.quoted ? "quote" : "post", extra.quoted ?? null])));
const sees = async (id, pid) => (await as(id, () => sql(`select id from posts where id = $1`, [pid]))).rows.length === 1;
const visitorSees = async (pid) => {
  await db.exec(`set role anon; select set_config('app.uid', '', false), set_config('request.jwt.claims', '{"role":"anon"}', false)`);
  try { return (await sql(`select id from posts where id = $1`, [pid])).rows.length === 1; } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`); }
};
const notifs = async (uid, type) => Number((await one(`select count(*) n from notifications where user_id = $1 and type::text = $2`, [uid, type])).n);

// --- Age at sign-up -----------------------------------------------------------------------
let p = await priv(aya);
assert((await teen(aya)) && !(await teen(awa)), "16 today is a teen, 1990 is not");
assert((await prof(aya)).protected && p.dm_policy === "following" && p.is_registered_voter === false, "a teen starts protected, messages from followed accounts, not a voter");
const q = await one(`select quiet_start, quiet_end from notification_prefs where user_id = $1`, [aya]);
assert(q.quiet_start === 22 && q.quiet_end === 7, "quiet from 22:00 to 07:00");
assert(!(await prof(awa)).protected && (await priv(awa)).dm_policy === "everyone", "an adult keeps the usual settings");
await fails(() => join("kid@x.ci", { handle: "kid", display_name: "Petit Koffi", birth_date: born(16, 1) }), "16 tomorrow is still 15");
assert(!(await one(`select 1 x from profiles where handle = 'kid'`)), "no profile is left for someone under 16");
assert(await teen(await join("t17@x.ci", { handle: "t17", display_name: "Kady Sylla", birth_date: born(18, 1) })), "18 tomorrow is still a teen");
assert(!(await teen(await join("t18@x.ci", { handle: "t18", display_name: "Issa Cissé", birth_date: born(18) }))), "18 today is an adult");

// --- Google / Apple: asked afterwards, once -------------------------------------------------
const kof = await join("kof@x.ci", { handle: "kof", display_name: "Kofi Diallo" });
assert((await priv(kof)).needs_birth_date && (await teen(kof)), "without a birth date: asked, and protected until answered");
await as(kof, () => sql(`update private_profiles set birth_date = '1980-01-01', needs_birth_date = false, vote_locality = 'Angré' where user_id = $1`, [kof]));
p = await priv(kof);
assert(p.birth_date === null && p.needs_birth_date === true, "a direct update cannot write the birth date");
assert(p.dm_policy === "everyone", "someone who has not answered yet loses none of their choices");
await fails(() => as(kof, () => sql(`select set_birth_date('2999-01-01')`)), "a date in the future");
assert((await as(kof, () => one(`select set_birth_date($1) r`, [adult]))).r === "adult", "an adult answers");
assert((await as(kof, () => one(`select set_birth_date($1) r`, [born(17)]))).r === "already", "and cannot answer again");
assert((await as(aya, () => one(`select set_birth_date($1) r`, [adult]))).r === "already" && (await teen(aya)), "a teen cannot become an adult by typing another date");
const zie = await join("zie@x.ci", { handle: "zie", display_name: "Ziè Traoré" });
assert((await as(zie, () => one(`select set_birth_date($1) r`, [born(14)]))).r === "too_young", "under 16");
p = await priv(zie);
assert(p.underage && p.birth_date === null && (await prof(zie)).suspended_until > new Date(), "closed to use, and the birth date is not kept");
assert((await as(zie, () => one(`select set_birth_date($1) r`, [adult]))).r === "already", "no second try");
await as(mod, () => sql(`update profiles set suspended_until = null where id = $1`, [zie])).catch(() => null);
await sql(`update profiles set suspended_until = null where id = $1`, [zie]);
assert(!(await priv(zie)).underage && (await priv(zie)).needs_birth_date, "lifting the sanction asks the question again");

// --- Nobody can ask about somebody else -----------------------------------------------------
await fails(() => as(yao, () => sql(`select is_teen($1)`, [aya])), "a member asking whether another is a teen");
await fails(() => as(yao, () => sql(`select record_age_signal($1, 'teen')`, [awa])), "a member declaring another a minor");
await fails(() => as(yao, () => sql(`select dm_allowed($1, $2)`, [awa, aya])), "a member asking who may write to whom");
assert((await as(yao, () => sql(`select * from private_profiles where user_id = $1`, [aya]))).rows.length === 0, "the birth date is read by its owner only");

// --- What the iPhone says about an account from before ---------------------------------------
const u15 = await join("u15@x.ci", { handle: "u15", display_name: "Paul Yapo", birth_date: adult });
await sql(`select record_age_signal($1, 'under16')`, [u15]);
assert((await one(`select suspended_until > now() + interval '10 years' as closed from profiles where id = $1`, [u15])).closed && (await one(`select underage and not needs_birth_date as ok from private_profiles where user_id = $1`, [u15])).ok, "the phone says under 16: the account is closed");
const old = await join("old@x.ci", { handle: "ancien", display_name: "Awa Ancienne", birth_date: adult });
await sql(`update private_profiles set birth_date = null where user_id = $1`, [old]);
assert(!(await teen(old)), "an account opened under the 18+ rule is an adult");
await sql(`select record_age_signal($1, 'minor')`, [old]);
assert((await teen(old)) && (await priv(old)).needs_birth_date && (await prof(old)).protected, "Apple says under 18: protected, and asked");
await sql(`select record_age_signal($1, 'adult')`, [old]);
assert(!(await priv(old)).minor_declared, "and the other way round");

// --- Protected posts --------------------------------------------------------------------------
const a1 = await post(aya, "Bonjour depuis Yopougon #lycee");
assert(a1.visibility === "followers" && a1.by_protection, "a protected account posts for its followers");
assert(!(await sees(yao, a1.id)) && !(await visitorSees(a1.id)) && (await sees(aya, a1.id)), "others and visitors do not see it");
assert(!(await one(`select 1 x from post_hashtags where post_id = $1`, [a1.id])), "it does not feed the trends");
await as(yao, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [yao, aya]));
assert(!(await one(`select 1 x from follows where follower_id = $1 and followee_id = $2`, [yao, aya])), "following asks first");
assert((await notifs(aya, "follow_request")) === 1 && (await notifs(aya, "follow")) === 0, "the request is told once");
assert((await as(yao, () => sql(`select * from follow_requests`))).rows.length === 1 && (await as(awa, () => sql(`select * from follow_requests`))).rows.length === 0, "a request is known to its two people only");
await fails(() => as(yao, () => sql(`insert into follow_requests (follower_id, followee_id) values ($1, $2)`, [awa, aya])), "writing a request by hand");
await fails(() => as(yao, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [awa, aya])), "asking in someone else's name");
await as(yao, () => sql(`select answer_follow_request($1, true)`, [yao]));
assert(!(await sees(yao, a1.id)), "nobody accepts their own request");
await as(aya, () => sql(`select answer_follow_request($1, true)`, [yao]));
assert((await sees(yao, a1.id)) && (await notifs(yao, "follow_accepted")) === 1, "accepted: the follower reads, and is told");
assert((await one(`select followers_count n from profiles where id = $1`, [aya])).n === 1, "the counter follows");
await fails(() => as(yao, () => sql(`insert into reposts (user_id, post_id) values ($1, $2)`, [yao, a1.id])), "a follower reposting");
await fails(() => post(yao, "regardez", { quoted: a1.id }), "a follower quoting");
await as(aya, () => sql(`insert into reposts (user_id, post_id) values ($1, $2)`, [aya, a1.id]));
await post(aya, "Merci @yao et @awa");
assert((await notifs(yao, "mention")) + (await notifs(yao, "following_post")) >= 1 && (await notifs(awa, "mention")) === 0, "a mention is told to followers only");
await as(aya, () => sql(`select remove_follower($1)`, [yao]));
assert(!(await sees(yao, a1.id)), "a removed follower no longer reads");
await as(awa, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [awa, aya]));
await as(aya, () => sql(`select answer_follow_request($1, false)`, [awa]));
assert(!(await one(`select 1 x from follow_requests where follower_id = $1`, [awa])) && (await notifs(awa, "follow_accepted")) === 0, "a refusal is silent");
await as(awa, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [awa, aya]));
await as(aya, () => sql(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [aya, awa]));
assert(!(await one(`select 1 x from follow_requests where follower_id = $1`, [awa])), "blocking drops the request");
await fails(() => as(awa, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [awa, aya])), "a blocked account asking");
assert(!(await as(yao, () => sql(`select id from suggested_profiles(50)`))).rows.some((r) => r.id === aya), "not among the suggestions");

// Any member may protect their posts, and go back.
const y1 = await post(yao, "Avant #abidjan");
await as(yao, () => sql(`update profiles set protected = true where id = $1`, [yao]));
assert(!(await visitorSees(y1.id)), "switching on covers the posts already written");
await as(yao, () => sql(`update profiles set protected = false where id = $1`, [yao]));
assert(await visitorSees(y1.id), "switching off shows them again");
await as(aya, () => sql(`update profiles set protected = false where id = $1`, [aya]));
assert((await visitorSees(a1.id)) && (await teen(aya)), "a teen may open their account, as on X, and keeps the other protections");
await as(aya, () => sql(`update profiles set protected = true where id = $1`, [aya]));
await sql(`update profiles set account_type = 'media' where id = $1`, [mod]);
await as(mod, () => sql(`update profiles set protected = true where id = $1`, [mod]));
assert(!(await prof(mod)).protected, "a media outlet, an institution or an official cannot be protected");

// --- Messages -------------------------------------------------------------------------------
const dm = (from, to) => as(from, () => one(`select get_or_create_dm($1) id`, [to]));
assert((await as(yao, () => one(`select dm_state($1) s`, [aya]))).s === "closed", "a stranger sees the door closed");
await fails(() => dm(yao, aya), "a stranger writing to a teen");
await fails(() => as(yao, () => sql(`select create_group('Groupe', $1)`, [[aya, kof]])), "a stranger adding a teen to a group");
await as(aya, () => sql(`update private_profiles set dm_policy = 'everyone' where user_id = $1`, [aya]));
assert((await priv(aya)).dm_policy === "following", "a teen cannot open messages to everyone");
await as(aya, () => sql(`insert into follows (follower_id, followee_id) values ($1, $2)`, [aya, yao]));
const c = (await dm(yao, aya)).id;
const say = (from, cid, text) => as(from, () => sql(`insert into messages (conversation_id, sender_id, text) values ($1, $2, $3)`, [cid, from, text]));
await say(yao, c, "Salut");
await as(aya, () => sql(`delete from follows where follower_id = $1`, [aya]));
await fails(() => say(yao, c, "Tu es là ?"), "writing again once they no longer follow, with no answer given");
await say(aya, c, "Oui");
await say(yao, c, "Super");
const g = (await as(aya, () => one(`select create_group('Lycée', $1) id`, [[yao, kof]]))).id;
await say(kof, g, "Bonjour le groupe");
await as(kof, () => sql(`update private_profiles set dm_policy = 'nobody' where user_id = $1`, [kof]));
await fails(() => dm(awa, kof), "someone new, when nobody may write");

// --- Sensitive photos -------------------------------------------------------------------------
const media = [{ type: "image", url: `https://jkkuzpqhyoynvbysjhkb.supabase.co/storage/v1/object/public/politique-media/${yao}/y.webp` }];
const s1 = await post(yao, "Attention violette", { media, sensitive: true });
assert((await sees(kof, s1.id)) && !(await sees(aya, s1.id)), "a sensitive post never reaches a teen");
assert((await as(aya, () => sql(`select id from search_posts('violette')`))).rows.length === 0 && (await as(kof, () => sql(`select id from search_posts('violette')`))).rows.length === 1, "nor by the search");
const s2 = await post(yao, "Une autre", { media });
await as(kof, () => sql(`insert into reports (reporter_id, post_id, reason) values ($1, $2, 'contenu_adulte')`, [kof, s2.id]));
assert(!(await sees(aya, s2.id)) && (await sees(kof, s2.id)), "reported as adult content: held back from teens");
await sql(`update reports set status = 'dismissed' where post_id = $1`, [s2.id]);
assert(await sees(aya, s2.id), "and shown again once a moderator dismissed it");
await as(mod, () => sql(`select set_post_sensitive($1, true)`, [s2.id]));
await fails(() => as(yao, () => sql(`select set_post_sensitive($1, false)`, [s2.id])), "the author taking off a moderator's mark");
await fails(() => as(kof, () => sql(`select set_post_sensitive($1, false)`, [s2.id])), "a member marking someone else's post");

// --- Kept for adults ----------------------------------------------------------------------------
await fails(() => sql(`insert into lives (author_id) values ($1)`, [aya]), "a teen going live");
const b = (await one(`insert into barometers (month, question, options, opens_at, closes_at) values ('2026-12-01', 'Test ?', '["Oui","Non"]', now() - interval '1 day', now() + interval '1 day') returning id`)).id;
const vote = (id) => as(id, () => sql(`insert into barometer_votes (barometer_id, user_id, option_idx) values ($1, $2, 0)`, [b, id]));
await fails(() => vote(aya), "a teen voting in the barometer");
await vote(kof);

console.log(`teen accounts: ${passed} checks passed`);
