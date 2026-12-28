-- 0036: people from 16 may join, and accounts under 18 are protected.
--
-- Ulrich, 2026-12-26: "on next build we will change admission to 16 years old with in app
-- controls just like X does". What X does for a known minor (help.x.com, "minors on X", read the
-- same day): posts protected by default, messages only from accounts they follow, sensitive media
-- withheld, a birth date that cannot be typed again once it says under 18. This file does it in
-- the database, so that no page, app version or script can go round it:
--
--   1. A private birth date, written once by set_birth_date() and never by an ordinary update.
--      Under 16: nothing is kept but the refusal. is_teen() answers for the database only;
--      nobody can ask it about somebody else.
--   2. "Protected posts" for every member (profiles.protected): follows become requests, posts
--      are for followers, no reposts or quotes. On by default under 18.
--   3. Who can write to you (private_profiles.dm_policy) for every member. Under 18, "everyone"
--      is not on offer.
--   4. Sensitive photos and videos (posts.sensitive), never served under 18; a post reported as
--      adult content is held back from them until a moderator has looked.
--   5. Under 18: no live of their own, no barometer vote, no office team, quiet at night.
--
-- Every restriction is worked out from the birth date, so it lifts by itself at 18.
-- Accounts opened before this file accepted the 18+ rule: they are adults unless Apple's age
-- range says otherwise (record_age_signal), and are then asked their birth date.
-- Safe to run twice.

set search_path = politique, extensions, public;

alter type notification_type add value if not exists 'follow_request';
alter type notification_type add value if not exists 'follow_accepted';
alter type report_reason add value if not exists 'moins_de_16';

-- ---------------------------------------------------------------------------
-- 1. Age
-- ---------------------------------------------------------------------------
alter table private_profiles add column if not exists birth_date date;
alter table private_profiles add column if not exists needs_birth_date boolean not null default false;
alter table private_profiles add column if not exists minor_declared boolean not null default false;
alter table private_profiles add column if not exists underage boolean not null default false;
alter table private_profiles add column if not exists dm_policy text not null default 'everyone';
do $$ begin
  alter table private_profiles add constraint private_profiles_dm_policy check (dm_policy in ('everyone', 'following', 'nobody'));
exception when duplicate_object then null; end $$;
comment on column private_profiles.birth_date is 'Private. Written once by set_birth_date(); never shown, never editable.';
comment on column private_profiles.minor_declared is 'The phone (Apple Declared Age Range) said under 18.';

/** Full years on a day in Abidjan (UTC). */
create or replace function age_on(d date, today date default (now() at time zone 'utc')::date) returns int
language sql immutable set search_path = politique, extensions, public as $$
  select extract(year from age(today, d))::int
$$;

/** Under 18, or not answered yet on a new account. For the database's own use: never callable by members. */
create or replace function is_teen(uid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select coalesce((
    select p.minor_declared or p.needs_birth_date or p.underage or (p.birth_date is not null and age_on(p.birth_date) < 18)
      from private_profiles p where p.user_id = uid), false)
$$;
revoke execute on function is_teen(uuid) from public, anon, authenticated;
grant execute on function is_teen(uuid) to service_role;

/** The same question, about oneself only. */
create or replace function my_teen() returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select auth.uid() is not null and is_teen(auth.uid())
$$;
revoke execute on function my_teen() from public;
grant execute on function my_teen() to anon, authenticated, service_role;

/** The settings an account under 18 starts with. */
create or replace function apply_teen_defaults(uid uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  update profiles set protected = true where id = uid and not protected;
  update private_profiles
     set dm_policy = case when dm_policy = 'everyone' then 'following' else dm_policy end,
         is_registered_voter = false
   where user_id = uid;
  -- Nothing rings from 22:00 to 07:00, unless they already chose their own hours.
  insert into notification_prefs (user_id, quiet_start, quiet_end) values (uid, 22, 7)
  on conflict (user_id) do update set quiet_start = 22, quiet_end = 7
   where notification_prefs.quiet_start is null and notification_prefs.quiet_end is null;
end $$;
revoke execute on function apply_teen_defaults(uuid) from public, anon, authenticated;

/** What a member may never write on their own private row, and the choices closed under 18. */
create or replace function trg_private_guard() returns trigger
language plpgsql set search_path = politique, extensions, public as $$
begin
  -- Only statements a member sends directly: the functions of this file run as their owner.
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    new.birth_date := null; new.minor_declared := false; new.underage := false; new.needs_birth_date := true;
  else
    new.birth_date := old.birth_date; new.minor_declared := old.minor_declared;
    new.underage := old.underage; new.needs_birth_date := old.needs_birth_date;
  end if;
  -- (An adult who has not answered yet must not lose their choices: set_birth_date settles it.)
  if my_teen() and not new.needs_birth_date then
    new.is_registered_voter := false;
    if new.dm_policy = 'everyone' then new.dm_policy := 'following'; end if;
  end if;
  return new;
end $$;
drop trigger if exists private_guard on private_profiles;
create trigger private_guard before insert or update on private_profiles for each row execute function trg_private_guard();

/**
 * The member's birth date, once. Answers 'adult', 'teen', 'too_young' or 'already'.
 * Under 16 the date itself is not kept: the account is closed to use until support lifts it.
 */
create or replace function set_birth_date(d date) returns text
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid(); p private_profiles%rowtype; today date := (now() at time zone 'utc')::date;
begin
  if me is null or acting_by() is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  if d is null or d > today or d < today - interval '120 years' then raise exception 'invalid_date' using errcode = 'P0001'; end if;
  select * into p from private_profiles where user_id = me for update;
  if not found then
    insert into private_profiles (user_id) values (me) returning * into p;
  end if;
  if p.birth_date is not null or p.underage then return 'already'; end if;
  if age_on(d) < 16 then
    update private_profiles set underage = true, needs_birth_date = false where user_id = me;
    update profiles set suspended_until = '2100-01-01' where id = me;
    return 'too_young';
  end if;
  update private_profiles set birth_date = d, needs_birth_date = false where user_id = me;
  if age_on(d) < 18 or p.minor_declared then perform apply_teen_defaults(me); return 'teen'; end if;
  return 'adult';
end $$;
revoke execute on function set_birth_date(date) from public, anon;
grant execute on function set_birth_date(date) to authenticated;

/** What the phone said (server only): 'teen' or 'minor' (under 18), 'under16', 'adult'. */
create or replace function record_age_signal(uid uuid, status text) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare p private_profiles%rowtype;
begin
  select * into p from private_profiles where user_id = uid for update;
  if not found then return; end if;
  if status = 'under16' then
    -- Closed until support has looked, as for a birth date under 16.
    if not p.underage then
      update private_profiles set underage = true, minor_declared = true, needs_birth_date = false where user_id = uid;
      update profiles set suspended_until = '2100-01-01' where id = uid;
    end if;
  elsif status in ('teen', 'minor') and not p.minor_declared then
    update private_profiles set minor_declared = true, needs_birth_date = needs_birth_date or birth_date is null where user_id = uid;
    perform apply_teen_defaults(uid);
  elsif status = 'adult' and p.minor_declared then
    update private_profiles set minor_declared = false where user_id = uid;
  end if;
end $$;
revoke execute on function record_age_signal(uuid, text) from public, anon, authenticated;
grant execute on function record_age_signal(uuid, text) to service_role;

-- A sanction lifted by a moderator also reopens an account closed by a mistyped birth date:
-- the question is then asked again.
create or replace function trg_profiles_unlock() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if old.suspended_until is not null and (new.suspended_until is null or new.suspended_until < now()) then
    update private_profiles set underage = false, needs_birth_date = true where user_id = new.id and underage;
  end if;
  return new;
end $$;
drop trigger if exists profiles_unlock on profiles;
create trigger profiles_unlock after update of suspended_until on profiles for each row execute function trg_profiles_unlock();

-- Joining: same as 0012, plus the birth date typed at sign-up. Without one (Google, Apple, an
-- older page), the app asks for it before anything else (needs_birth_date).
create or replace function join_politique(meta jsonb default null) returns boolean
language plpgsql security definer set search_path = politique, extensions, public as $$
declare
  uid uuid := auth.uid();
  u record;
  m jsonb;
  h text;
  n text;
  born date;
begin
  if uid is null then return false; end if;
  if exists (select 1 from profiles where id = uid) then return false; end if;
  select id, email, phone, raw_user_meta_data into u from auth.users where id = uid;
  if not found then return false; end if;
  if (not setting_bool('signups_open') or setting_bool('maintenance', false))
     and not exists (select 1 from owner_claims where email = lower(u.email)) then
    return false;
  end if;
  m := coalesce(meta, case when u.raw_user_meta_data->>'app' = 'politique' then u.raw_user_meta_data end, '{}'::jsonb);
  if m->>'birth_date' ~ '^\d{4}-\d{2}-\d{2}$' then
    begin
      born := (m->>'birth_date')::date;
    exception when others then born := null;
    end;
  end if;
  if born is not null and (born > now()::date or born < now()::date - interval '120 years') then born := null; end if;
  if born is not null and age_on(born) < 16 then raise exception 'too_young' using errcode = 'P0001'; end if;
  h := lower(coalesce(m->>'handle', ''));
  if h !~ '^[a-z0-9_]{3,20}$' or is_reserved_handle(h) or exists (select 1 from profiles where handle = h) then
    h := 'u' || substr(replace(uid::text, '-', ''), 1, 12);
  end if;
  n := clean_display_name(m->>'display_name');
  insert into profiles (id, handle, display_name, lang, needs_name)
  values (uid, h, case when valid_display_name(n) then n else h end,
          case when m->>'lang' = 'en' then 'en' else 'fr' end,
          not valid_display_name(n));
  insert into private_profiles (user_id, vote_region_id, vote_department_id, vote_commune_id, vote_locality, is_registered_voter, phone, birth_date, needs_birth_date)
  values (uid,
          nullif(m->>'vote_region_id', '')::smallint,
          nullif(m->>'vote_department_id', '')::smallint,
          nullif(m->>'vote_commune_id', '')::smallint,
          left(nullif(m->>'vote_locality', ''), 100),
          case when m ? 'is_registered_voter' then (m->>'is_registered_voter')::boolean else null end,
          u.phone, born, born is null);
  if born is not null and age_on(born) < 18 then perform apply_teen_defaults(uid); end if;
  return true;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Protected posts and follow requests
-- ---------------------------------------------------------------------------
alter table profiles add column if not exists protected boolean not null default false;
grant update (protected) on profiles to authenticated;
alter table posts add column if not exists by_protection boolean not null default false;
comment on column posts.by_protection is 'Followers-only because the account is protected: goes back to public when it no longer is.';

create table if not exists follow_requests (
  follower_id uuid not null references profiles(id) on delete cascade,
  followee_id uuid not null references profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follow_requests_followee on follow_requests(followee_id, created_at desc);
alter table follow_requests enable row level security;
revoke all on follow_requests from anon, authenticated;
grant select, delete on follow_requests to authenticated;
grant all on follow_requests to service_role;
drop policy if exists follow_requests_read on follow_requests;
create policy follow_requests_read on follow_requests for select
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));
drop policy if exists follow_requests_cancel on follow_requests;
create policy follow_requests_cancel on follow_requests for delete using (follower_id = (select auth.uid()));
create or replace trigger rate_follow_requests before insert on follow_requests for each row
  execute function trg_rate_limit('follower_id', '30', '1 minute', '200', '1 hour');

/** An elected official, an institution or a media outlet speaks in public: their account cannot be protected. */
create or replace function trg_profiles_public_role() returns trigger
language plpgsql set search_path = politique, extensions, public as $$
begin
  if new.account_type <> 'citoyen' then new.protected := false; end if;
  return new;
end $$;
drop trigger if exists profiles_public_role on profiles;
create trigger profiles_public_role before insert or update of protected, account_type on profiles for each row execute function trg_profiles_public_role();

/** Switching protection on or off moves the posts already written, in one go. */
create or replace function trg_profiles_protected() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.protected and not old.protected then
    -- A live and a question to an official are public by nature, and stay so.
    update posts p set visibility = 'followers', by_protection = true
     where p.author_id = new.id and p.visibility = 'public' and p.live_id is null
       and not exists (select 1 from interpellations i where i.post_id = p.id);
    delete from post_hashtags h using posts p where h.post_id = p.id and p.author_id = new.id and p.by_protection;
  elsif old.protected and not new.protected then
    update posts set visibility = 'public', by_protection = false where author_id = new.id and by_protection;
  end if;
  return new;
end $$;
drop trigger if exists profiles_protected on profiles;
create trigger profiles_protected after update on profiles for each row
  when (old.protected is distinct from new.protected) execute function trg_profiles_protected();

/** A new post of a protected account is for its followers; nobody passes on somebody else's. */
create or replace function trg_posts_protect() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if request_role() <> 'service_role' then new.age_held := false; end if;
  new.by_protection := false;
  if new.visibility = 'public' and new.live_id is null and coalesce((select protected from profiles where id = new.author_id), false) then
    new.visibility := 'followers';
    new.by_protection := true;
  end if;
  if new.quoted_id is not null and exists (select 1 from posts q where q.id = new.quoted_id and q.visibility = 'followers' and q.author_id <> new.author_id) then
    raise exception 'protected_post' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists posts_protect on posts;
create trigger posts_protect before insert on posts for each row execute function trg_posts_protect();

/** Trends count public posts only. Runs after posts_after, which files the hashtags. */
create or replace function trg_posts_untrend() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  delete from post_hashtags where post_id = new.id;
  return null;
end $$;
drop trigger if exists posts_untrend on posts;
create trigger posts_untrend after insert or update of text on posts for each row
  when (new.visibility = 'followers') execute function trg_posts_untrend();

/** A question to an official is public, whoever asks it. */
create or replace function trg_interpellation_public() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.post_id is not null then
    update posts set visibility = 'public', by_protection = false where id = new.post_id and by_protection;
  end if;
  return new;
end $$;
drop trigger if exists interpellation_public on interpellations;
create trigger interpellation_public after insert on interpellations for each row execute function trg_interpellation_public();

create or replace function post_open_to_all(pid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select exists (select 1 from posts where id = pid and (visibility = 'public' or author_id = auth.uid()))
$$;
revoke execute on function post_open_to_all(uuid) from public, anon;
grant execute on function post_open_to_all(uuid) to authenticated;
drop policy if exists reposts_public_only on reposts;
create policy reposts_public_only on reposts as restrictive for insert to authenticated with check (post_open_to_all(post_id));

/** Following a protected account asks first. Accepting (below) is the only way past this. */
create or replace function trg_follows_protected() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid(); fresh boolean;
begin
  if coalesce(current_setting('politique.follow_ok', true), '') = 'on'
     or not coalesce((select protected from profiles where id = new.followee_id), false) then
    delete from follow_requests where follower_id = new.follower_id and followee_id = new.followee_id;
    return new;
  end if;
  if exists (select 1 from follows where follower_id = new.follower_id and followee_id = new.followee_id) then return null; end if;
  -- No row is inserted below, so the policy on follows never runs: its checks are made here.
  if me is not null and (new.follower_id <> me or is_suspended(me) or not feature_allowed('interactions')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if exists (select 1 from blocks where (blocker_id = new.follower_id and blocked_id = new.followee_id)
                                     or (blocker_id = new.followee_id and blocked_id = new.follower_id)) then
    raise exception 'blocked' using errcode = 'P0001';
  end if;
  insert into follow_requests (follower_id, followee_id) values (new.follower_id, new.followee_id) on conflict do nothing;
  get diagnostics fresh = row_count;
  -- Asking again after a refusal does not ring again for a week.
  if fresh and not exists (select 1 from notifications where user_id = new.followee_id and actor_id = new.follower_id
                              and type::text = 'follow_request' and created_at > now() - interval '7 days') then
    insert into notifications (user_id, actor_id, type) values (new.followee_id, new.follower_id, 'follow_request');
  end if;
  return null;
end $$;
drop trigger if exists follows_protected on follows;
create trigger follows_protected before insert on follows for each row execute function trg_follows_protected();

create or replace function answer_follow_request(follower uuid, accept boolean) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from follow_requests where follower_id = follower and followee_id = me;
  if not found then return; end if;
  if accept and not is_blocked_between(me, follower) then
    perform set_config('politique.follow_ok', 'on', true);
    insert into follows (follower_id, followee_id) values (follower, me) on conflict do nothing;
    perform set_config('politique.follow_ok', 'off', true);
    -- They accepted it themselves: "X follows you" would tell them nothing.
    delete from notifications where user_id = me and actor_id = follower and type::text in ('follow', 'follow_request') and created_at > now() - interval '30 days';
    insert into notifications (user_id, actor_id, type) values (follower, me, 'follow_accepted');
  else
    delete from notifications where user_id = me and actor_id = follower and type::text = 'follow_request';
  end if;
end $$;
revoke execute on function answer_follow_request(uuid, boolean) from public, anon;
grant execute on function answer_follow_request(uuid, boolean) to authenticated;

/** Takes somebody off one's followers, without blocking them and without telling them. */
create or replace function remove_follower(follower uuid) returns void
language sql security definer set search_path = politique, extensions, public as $$
  delete from follows where follower_id = follower and followee_id = auth.uid() and auth.uid() is not null
$$;
revoke execute on function remove_follower(uuid) from public, anon;
grant execute on function remove_follower(uuid) to authenticated;

create or replace function trg_blocks_requests() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  delete from follow_requests where (follower_id = new.blocker_id and followee_id = new.blocked_id)
                                 or (follower_id = new.blocked_id and followee_id = new.blocker_id);
  return new;
end $$;
drop trigger if exists blocks_requests on blocks;
create trigger blocks_requests after insert on blocks for each row execute function trg_blocks_requests();

/** Nobody is told (or shown, on a locked screen) something about a post they may not read. */
create or replace function trg_notifications_protected() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare p record;
begin
  if new.post_id is null then return new; end if;
  select author_id, visibility, sensitive or age_held as held into p from posts where id = new.post_id;
  if not found or p.author_id = new.user_id then return new; end if;
  if p.visibility = 'followers' and not exists (select 1 from follows where follower_id = new.user_id and followee_id = p.author_id) then return null; end if;
  if p.held and is_teen(new.user_id) then return null; end if;
  return new;
end $$;
drop trigger if exists notifications_protected on notifications;
create trigger notifications_protected before insert on notifications for each row execute function trg_notifications_protected();

create or replace function notif_category(t notification_type) returns text
language sql immutable set search_path = politique, extensions, public as $$
  select case t::text
    when 'like' then 'likes'
    when 'repost' then 'reposts'
    when 'reply' then 'replies'
    when 'quote' then 'replies'
    when 'mention' then 'mentions'
    when 'follow' then 'follows'
    when 'follow_request' then 'follows'
    when 'follow_accepted' then 'follows'
    when 'following_post' then 'following_posts'
    when 'official_post' then 'official_posts'
    when 'permanence' then 'official_posts'
    when 'message' then 'messages'
    when 'message_reaction' then 'messages'
    when 'interpellation_answer' then 'civic'
    when 'interpellation_new' then 'civic'
    when 'proposition_new' then 'civic'
    when 'context_note' then 'civic'
    when 'poll_end' then 'civic'
    when 'report_update' then 'civic'
    when 'alert' then 'alerts'
    when 'reminder' then 'reminders'
    when 'live' then 'lives'
    when 'pharmacy' then 'pharmacies'
    when 'price' then 'prices'
    when 'opportunity' then 'jobs'
    else 'account'
  end
$$;

-- Same as 0027, without protected accounts: they are found by people who look for them.
create or replace function politique.suggested_profiles(lim int default 6) returns setof politique.profiles
language sql stable security definer set search_path = politique, extensions, public as $$
  select p.* from profiles p
  where p.id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
    and p.deleted_at is null and p.suspended_until is null and not p.protected
    and not exists (select 1 from follows f where f.follower_id = auth.uid() and f.followee_id = p.id)
    and not is_blocked_between(auth.uid(), p.id)
  order by (p.id in (select profile_id from my_officials() where profile_id is not null)) desc,
           p.verified desc, p.followers_count desc
  limit least(greatest(coalesce(lim, 6), 1), 50)
$$;

-- ---------------------------------------------------------------------------
-- 3. Who can write to you
-- ---------------------------------------------------------------------------
/** May `sender` write to `recipient` one to one, or put them in a group? The database's own use. */
create or replace function dm_allowed(sender uuid, recipient uuid) returns boolean
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare pol text;
begin
  select case when dm_policy = 'everyone' and is_teen(recipient) then 'following' else dm_policy end
    into pol from private_profiles where user_id = recipient;
  if coalesce(pol, 'everyone') = 'everyone' then return true; end if;
  if pol = 'following' and exists (select 1 from follows where follower_id = recipient and followee_id = sender) then return true; end if;
  -- They already answered in this conversation: it stays open (blocking closes it).
  return exists (
    select 1 from conversations c
      join conversation_members a on a.conversation_id = c.id and a.user_id = sender
      join messages m on m.conversation_id = c.id and m.sender_id = recipient
     where not c.is_group);
end $$;
revoke execute on function dm_allowed(uuid, uuid) from public, anon, authenticated;
grant execute on function dm_allowed(uuid, uuid) to service_role;

/** 'open', 'blocked', or 'closed' (this person chose who can write to them). Never says why. */
create or replace function dm_state(other uuid) returns text
language sql stable security definer set search_path = politique, extensions, public as $$
  select case when auth.uid() is null or other is null or other = auth.uid() then 'closed'
              when is_blocked_between(auth.uid(), other) then 'blocked'
              when not dm_allowed(auth.uid(), other) then 'closed'
              else 'open' end
$$;
revoke execute on function dm_state(uuid) from public, anon;
grant execute on function dm_state(uuid) to authenticated;

create or replace function politique.get_or_create_dm(other uuid) returns uuid
language plpgsql security definer set search_path = politique, extensions, public as $$
declare cid uuid; me uuid := auth.uid();
begin
  if me is null or other is null or other = me then raise exception 'invalid'; end if;
  if is_blocked_between(me, other) then raise exception 'blocked'; end if;
  select c.id into cid from conversations c
   join conversation_members a on a.conversation_id = c.id and a.user_id = me
   join conversation_members b on b.conversation_id = c.id and b.user_id = other
   where not c.is_group limit 1;
  if cid is null then
    if not exists (select 1 from profiles where id = other and deleted_at is null) then raise exception 'invalid'; end if;
    if is_suspended(me) then raise exception 'suspended'; end if;
    if not dm_allowed(me, other) then raise exception 'dm_closed' using errcode = 'P0001'; end if;
    insert into conversations (is_group, created_by) values (false, me) returning id into cid;
    insert into conversation_members (conversation_id, user_id) values (cid, me), (cid, other);
  end if;
  return cid;
end $$;

create or replace function politique.dm_open(cid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select not exists (
    select 1
      from conversations c
      join conversation_members o on o.conversation_id = c.id and o.user_id <> auth.uid()
     where c.id = cid and not c.is_group
       and (exists (select 1 from blocks b where (b.blocker_id = auth.uid() and b.blocked_id = o.user_id)
                                              or (b.blocker_id = o.user_id and b.blocked_id = auth.uid()))
            or not dm_allowed(auth.uid(), o.user_id)))
$$;

/** Groups: people who do not take messages from the one adding them are left out of reach. */
create or replace function trg_members_dm_policy() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null or new.user_id = me or new.left_at is not null then return new; end if;
  if tg_op = 'UPDATE' and old.left_at is null then return new; end if;
  if not exists (select 1 from conversations where id = new.conversation_id and is_group) then return new; end if;
  if not dm_allowed(me, new.user_id) then raise exception 'dm_closed' using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists members_dm_policy on conversation_members;
create trigger members_dm_policy before insert or update of left_at on conversation_members for each row execute function trg_members_dm_policy();

-- ---------------------------------------------------------------------------
-- 4. Sensitive photos and videos
-- ---------------------------------------------------------------------------
alter table posts add column if not exists sensitive boolean not null default false;
alter table posts add column if not exists age_held boolean not null default false;
alter table posts add column if not exists sensitive_by_staff boolean not null default false;
comment on column posts.sensitive is 'Photos or video behind a warning, never served to members under 18.';
comment on column posts.age_held is 'Reported as adult content: kept from members under 18 until a moderator decides.';

drop policy if exists posts_age on posts;
create policy posts_age on posts as restrictive for select
  using (not (sensitive or age_held) or author_id = (select auth.uid()) or not (select my_teen()));

/** The author marks their own post; a moderator marks any, and only a moderator takes that mark off. */
create or replace function set_post_sensitive(pid uuid, mark boolean) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare p posts%rowtype;
begin
  select * into p from posts where id = pid and deleted_at is null;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
  if is_moderator() then
    update posts set sensitive = mark, sensitive_by_staff = mark, age_held = false where id = pid;
  elsif p.author_id = auth.uid() and (mark or not p.sensitive_by_staff) then
    update posts set sensitive = mark where id = pid;
  else
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;
revoke execute on function set_post_sensitive(uuid, boolean) from public, anon;
grant execute on function set_post_sensitive(uuid, boolean) to authenticated;

create or replace function trg_reports_age_hold() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.post_id is null or new.reason <> 'contenu_adulte' then return new; end if;
  update posts set age_held = exists (
    select 1 from reports r where r.post_id = new.post_id and r.reason = 'contenu_adulte' and r.status <> 'dismissed')
   where id = new.post_id;
  return new;
end $$;
drop trigger if exists reports_age_hold on reports;
create trigger reports_age_hold after insert or update of status on reports for each row execute function trg_reports_age_hold();

-- Search answers posts directly, past the policies: same as 0027 with the same rule.
create or replace function politique.search_posts(q text, lim int default 30) returns setof politique.posts
language sql stable security definer set search_path = politique, extensions, public as $$
  select p.* from posts p
  where p.deleted_at is null and p.is_hidden = false and p.visibility = 'public'
    and (not (p.sensitive or p.age_held) or not (select my_teen()))
    and p.search @@ websearch_to_tsquery('french', f_unaccent(left(q, 200)))
  order by ts_rank(p.search, websearch_to_tsquery('french', f_unaccent(left(q, 200)))) desc, p.created_at desc
  limit least(greatest(coalesce(lim, 30), 1), 50)
$$;

-- ---------------------------------------------------------------------------
-- 5. Kept for adults
-- ---------------------------------------------------------------------------
create or replace function trg_adults_only() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare uid uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if is_teen(uid) then raise exception '%', tg_argv[1] using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists lives_adults on lives;
create trigger lives_adults before insert on lives for each row execute function trg_adults_only('author_id', 'adults_only');
drop trigger if exists live_guests_adults on live_guests;
create trigger live_guests_adults before insert on live_guests for each row execute function trg_adults_only('user_id', 'adults_only');
-- Same answer as for a handle that does not exist: an invitation must not reveal an age.
drop trigger if exists office_members_adults on office_members;
create trigger office_members_adults before insert on office_members for each row execute function trg_adults_only('profile_id', 'member_not_found');

drop policy if exists barometer_votes_adults on barometer_votes;
create policy barometer_votes_adults on barometer_votes as restrictive for insert to authenticated with check (not (select my_teen()));

revoke execute on function age_on(date, date) from public, anon;
grant execute on function age_on(date, date) to authenticated, service_role;
revoke execute on function trg_private_guard(), trg_profiles_unlock(), trg_profiles_public_role(), trg_profiles_protected(),
  trg_posts_protect(), trg_posts_untrend(), trg_interpellation_public(), trg_follows_protected(), trg_blocks_requests(),
  trg_notifications_protected(), trg_members_dm_policy(), trg_reports_age_hold(), trg_adults_only() from public, anon, authenticated;

notify pgrst, 'reload schema';
