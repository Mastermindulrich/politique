-- 0029: notifications that cover the whole platform, and settings members can shape.
--
-- What it adds:
--   * notification_prefs.options (jsonb) and paused_until: per-category choices made in
--     Settings > Notifications, read by the database itself, so every notification respects them
--     whatever created it:
--       communes        extra communes (up to 5) on top of the voting commune, for alerts,
--                       on-duty pharmacies and jobs. The voting commune itself stays private.
--       from            {replies|mentions|likes|reposts: "everyone" | "following"}
--       alerts_level    "all" (default) or "important" (vigilance and urgent only)
--       prices_fuel, prices_gas (default true), prices_always (default false: only on a change)
--       jobs_kinds      array of opportunity kinds (default: every kind); jobs_national (default true)
--       quiet_allow     {calls, following_messages, urgent} what still rings during quiet hours
--                       or a pause (defaults: calls and urgent alerts yes, messages no)
--     paused_until: "Pause all" for an hour, until tomorrow morning... (push only; the list stays).
--   * New notification types, each in a category members can switch off:
--       pharmacy           this week's on-duty pharmacies in my communes (category pharmacies)
--       price              the official fuel / butane prices of the month (category prices)
--       opportunity        a job, exam, internship... in my communes or national (category jobs)
--       interpellation_new a citizen asks an official a public question: the official is told (civic)
--       proposition_new    an idea or a report in a commune: its officials are told (civic)
--       permanence         an official schedules an online surgery: followers and constituents (official_posts)
--       context_note       a context note is now shown on a post you wrote, liked or reposted (civic)
--       message_reaction   someone reacted to your message (messages; push only, no badge)
--   * One push gate (notif_push_ok) for pause, quiet hours and their exceptions.
--
-- Additive only: nothing is removed or renamed. Safe to run twice.
set search_path = politique, extensions, public;

alter type notification_type add value if not exists 'pharmacy';
alter type notification_type add value if not exists 'price';
alter type notification_type add value if not exists 'opportunity';
alter type notification_type add value if not exists 'interpellation_new';
alter type notification_type add value if not exists 'proposition_new';
alter type notification_type add value if not exists 'permanence';
alter type notification_type add value if not exists 'context_note';
alter type notification_type add value if not exists 'message_reaction';

-- ---------------------------------------------------------------------------
-- 1. Preferences: options and pause
-- ---------------------------------------------------------------------------
alter table notification_prefs add column if not exists options jsonb not null default '{}'::jsonb;
alter table notification_prefs add column if not exists paused_until timestamptz;
do $$ begin
  alter table notification_prefs add constraint notification_prefs_options_shape
    check (jsonb_typeof(options) = 'object' and octet_length(options::text) <= 4000);
exception when duplicate_object then null;
end $$;

-- Members can write their own row through the API: every read below survives any value.
create or replace function jb_bool(j jsonb, k text, dflt boolean) returns boolean
language sql immutable set search_path = politique, extensions, public as $$
  select case when jsonb_typeof(j -> k) = 'boolean' then (j ->> k)::boolean else dflt end
$$;
create or replace function jb_text(j jsonb, k text, dflt text) returns text
language sql immutable set search_path = politique, extensions, public as $$
  select case when jsonb_typeof(j -> k) = 'string' then j ->> k else dflt end
$$;

create or replace function notif_options(uid uuid) returns jsonb
language sql stable security definer set search_path = politique, extensions, public as $$
  select coalesce((select options from notification_prefs where user_id = uid), '{}'::jsonb)
$$;

-- The communes a member hears about: where they vote, plus up to five they chose.
create or replace function member_communes(uid uuid) returns smallint[]
language sql stable security definer set search_path = politique, extensions, public as $$
  select coalesce(array_agg(distinct c), '{}'::smallint[]) from (
    select vote_commune_id as c from private_profiles where user_id = uid and vote_commune_id is not null
    union
    select x::text::smallint from notification_prefs np, jsonb_array_elements(case when jsonb_typeof(np.options -> 'communes') = 'array' then np.options -> 'communes' else '[]'::jsonb end) with ordinality as e(x, i)
    where np.user_id = uid and jsonb_typeof(x) = 'number' and i <= 5
      and exists (select 1 from ci_communes cc where cc.id::text = x::text)
  ) s
$$;

-- ---------------------------------------------------------------------------
-- 2. Categories
-- ---------------------------------------------------------------------------
create or replace function notif_category(t notification_type) returns text
language sql immutable set search_path = politique, extensions, public as $$
  select case t::text
    when 'like' then 'likes'
    when 'repost' then 'reposts'
    when 'reply' then 'replies'
    when 'quote' then 'replies'
    when 'mention' then 'mentions'
    when 'follow' then 'follows'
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

-- Category switches only (in the app / on devices). Quiet hours and the pause are in notif_push_ok.
create or replace function notif_wanted(uid uuid, t notification_type, for_push boolean) returns boolean
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare p notification_prefs%rowtype; cat text := notif_category(t);
begin
  if cat = 'account' then return true; end if;
  select * into p from notification_prefs where user_id = uid;
  if not found then return notif_default(cat, for_push); end if;
  -- Push needs the in-app setting too: switching a category off silences it everywhere.
  if not jb_bool(p.inapp, cat, notif_default(cat, false)) then return false; end if;
  if for_push and not jb_bool(p.push, cat, notif_default(cat, true)) then return false; end if;
  return true;
end $$;

-- Quiet hours (Abidjan time, UTC+0) or a pause, with what the member lets through.
create or replace function notif_push_ok(uid uuid, t notification_type, actor uuid, ref uuid) returns boolean
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare p notification_prefs%rowtype; h int; held boolean := false; allow jsonb;
begin
  if not notif_wanted(uid, t, true) then return false; end if;
  if notif_category(t) = 'account' then return true; end if;
  select * into p from notification_prefs where user_id = uid;
  if not found then return true; end if;
  if p.paused_until is not null and p.paused_until > now() then held := true; end if;
  if not held and p.quiet_start is not null and p.quiet_end is not null and p.quiet_start <> p.quiet_end then
    h := extract(hour from now() at time zone 'Africa/Abidjan');
    held := (p.quiet_start < p.quiet_end and h >= p.quiet_start and h < p.quiet_end)
         or (p.quiet_start > p.quiet_end and (h >= p.quiet_start or h < p.quiet_end));
  end if;
  if not held then return true; end if;
  allow := case when jsonb_typeof(p.options -> 'quiet_allow') = 'object' then p.options -> 'quiet_allow' else '{}'::jsonb end;
  if t = 'message' and jb_bool(allow, 'following_messages', false) and actor is not null
     and exists (select 1 from follows f where f.follower_id = uid and f.followee_id = actor) then
    return true;
  end if;
  if t = 'alert' and jb_bool(allow, 'urgent', true)
     and exists (select 1 from commune_alerts a where a.id = ref and a.level = 'urgent') then
    return true;
  end if;
  return false;
end $$;

-- ---------------------------------------------------------------------------
-- 3. One gate for every notification (as in 0004), plus "only from accounts I follow"
-- ---------------------------------------------------------------------------
create or replace function trg_notifications_filter() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare cat text := notif_category(new.type); opt jsonb;
begin
  if new.actor_id is not null and cat <> 'account' then
    if new.actor_id = new.user_id then return null; end if;
    if exists (select 1 from blocks where (blocker_id = new.user_id and blocked_id = new.actor_id)
                                       or (blocker_id = new.actor_id and blocked_id = new.user_id)) then
      return null;
    end if;
    if new.type not in ('message', 'message_reaction') and exists (select 1 from mutes where muter_id = new.user_id and muted_id = new.actor_id) then
      return null;
    end if;
    if cat in ('replies', 'mentions', 'likes', 'reposts') then
      opt := notif_options(new.user_id);
      if jsonb_typeof(opt -> 'from') = 'object' and jb_text(opt -> 'from', cat, 'everyone') = 'following'
         and not exists (select 1 from follows f where f.follower_id = new.user_id and f.followee_id = new.actor_id) then
        return null;
      end if;
    end if;
  end if;
  if not notif_wanted(new.user_id, new.type, false) then return null; end if;
  return new;
end $$;

-- Push sender (as in 0004), through the new gate.
create or replace function trg_notifications_push() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare ids uuid[]; chunk uuid[]; url text; secret text; i int;
begin
  if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then return null; end if;
  select array_agg(n.id) into ids
  from new_rows n
  where exists (select 1 from push_subscriptions s where s.user_id = n.user_id)
    and notif_push_ok(n.user_id, n.type, n.actor_id, n.ref_id);
  if ids is null then return null; end if;
  execute $q$select (select decrypted_secret from vault.decrypted_secrets where name = 'politique_push_url' limit 1),
                    (select decrypted_secret from vault.decrypted_secrets where name = 'politique_push_secret' limit 1)$q$
    into url, secret;
  if url is null or secret is null then return null; end if;
  i := 1;
  while i <= array_length(ids, 1) loop
    chunk := ids[i:i + 499];
    execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 8000)'
      using url, jsonb_build_object('ids', to_jsonb(chunk)),
            jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || secret);
    i := i + 500;
  end loop;
  return null;
exception when others then
  raise warning 'push dispatch skipped: %', sqlerrm;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Commune alerts: my communes, and the level I care about (replaces 0015's body)
-- ---------------------------------------------------------------------------
create or replace function trg_commune_alerts_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.cancelled_at is not null then return new; end if;
  insert into notifications (user_id, actor_id, type, ref_id)
  select p.id, null, 'alert'::notification_type, new.id
  from profiles p
  where p.deleted_at is null
    and (new.commune_id is null or new.commune_id = any(member_communes(p.id)))
    and (new.level <> 'info' or jb_text(notif_options(p.id), 'alerts_level', 'all') = 'all')
  limit 200000;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 5. On-duty pharmacies: once a week, when the new list lands (import or moderator)
-- ---------------------------------------------------------------------------
create or replace function trg_pharmacies_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  insert into notifications (user_id, actor_id, type, ref_id)
  select distinct on (m.uid) m.uid, null, 'pharmacy'::notification_type, nr.id
  from new_rows nr
  join (select p.id as uid, member_communes(p.id) as cs, (select vote_commune_id from private_profiles where user_id = p.id) as home
        from profiles p where p.deleted_at is null) m on nr.commune_id = any(m.cs)
  where nr.ends_on >= current_date and nr.starts_on <= current_date + 2
    and not exists (select 1 from notifications n where n.user_id = m.uid and n.type = 'pharmacy' and n.created_at > now() - interval '5 days')
  order by m.uid, (nr.commune_id = m.home) desc nulls last
  limit 200000;
  return null;
exception when others then
  -- Never let a notification problem stop the week's list from loading.
  raise warning 'pharmacy notifications skipped: %', sqlerrm;
  return null;
end $$;
drop trigger if exists pharmacies_notify on pharmacies_garde;
create trigger pharmacies_notify after insert on pharmacies_garde
  referencing new table as new_rows for each statement execute function trg_pharmacies_notify();

-- ---------------------------------------------------------------------------
-- 6. Official prices: one notification per member per batch, by default only when a price changes
-- ---------------------------------------------------------------------------
create or replace function trg_prices_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare prev numeric; changed boolean; grp text;
begin
  -- Loading old months (history) says nothing to anyone.
  if new.valid_from < current_date - 31 or new.valid_from > current_date + 31 then return new; end if;
  select price_fcfa into prev from price_notices
   where product = new.product and valid_from < new.valid_from order by valid_from desc limit 1;
  changed := prev is distinct from new.price_fcfa;
  grp := case when new.product like 'butane%' or new.product like 'gaz%' then 'prices_gas' else 'prices_fuel' end;
  insert into notifications (user_id, actor_id, type, ref_id)
  select p.id, null, 'price'::notification_type, new.id
  from profiles p left join notification_prefs np on np.user_id = p.id
  where p.deleted_at is null
    and jb_bool(coalesce(np.options, '{}'::jsonb), grp, true)
    and (changed or jb_bool(coalesce(np.options, '{}'::jsonb), 'prices_always', false))
    and not exists (select 1 from notifications n where n.user_id = p.id and n.type = 'price' and n.created_at > now() - interval '20 hours')
  limit 200000;
  return new;
exception when others then
  raise warning 'price notifications skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists prices_notify on price_notices;
create trigger prices_notify after insert on price_notices for each row execute function trg_prices_notify();

-- ---------------------------------------------------------------------------
-- 7. Jobs, exams, internships...: my communes, national ones if I want them, the kinds I chose
-- ---------------------------------------------------------------------------
create or replace function trg_opportunities_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.is_hidden or (new.deadline is not null and new.deadline < current_date) then return new; end if;
  insert into notifications (user_id, actor_id, type, ref_id)
  select p.id, null, 'opportunity'::notification_type, new.id
  from profiles p left join notification_prefs np on np.user_id = p.id
  where p.deleted_at is null and p.id is distinct from new.author_id
    and (jsonb_typeof(np.options -> 'jobs_kinds') is distinct from 'array' or np.options -> 'jobs_kinds' ? new.kind)
    and ((new.commune_id is null and jb_bool(coalesce(np.options, '{}'::jsonb), 'jobs_national', true))
         or (new.commune_id is not null and new.commune_id = any(member_communes(p.id))))
  limit 200000;
  return new;
exception when others then
  raise warning 'job notifications skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists opportunities_notify on opportunities;
create trigger opportunities_notify after insert on opportunities for each row execute function trg_opportunities_notify();

-- ---------------------------------------------------------------------------
-- 8. Citizens and officials: questions and ideas reach the officials concerned
-- ---------------------------------------------------------------------------
create or replace function trg_interpellations_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  insert into notifications (user_id, actor_id, type, post_id, ref_id)
  select distinct u, new.author_id, 'interpellation_new'::notification_type, new.post_id, new.id
  from officials o, unnest(array[o.profile_id, o.personal_profile_id]) as u
  where o.id = new.official_id and u is not null;
  return new;
exception when others then
  raise warning 'interpellation notifications skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists interpellations_notify on interpellations;
create trigger interpellations_notify after insert on interpellations for each row execute function trg_interpellations_notify();

create or replace function trg_propositions_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  insert into notifications (user_id, actor_id, type, ref_id)
  select distinct u, new.author_id, 'proposition_new'::notification_type, new.id
  from officials o, unnest(array[o.profile_id, o.personal_profile_id]) as u
  where o.commune_id = new.commune_id and u is not null
  limit 200;
  return new;
exception when others then
  raise warning 'proposition notifications skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists propositions_notify on propositions;
create trigger propositions_notify after insert on propositions for each row execute function trg_propositions_notify();

-- An online surgery: the host's followers and the members who vote in the official's commune.
create or replace function trg_permanences_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare cid smallint;
begin
  select commune_id into cid from officials where id = new.official_id;
  insert into notifications (user_id, actor_id, type, post_id, ref_id)
  select u, new.host_id, 'permanence'::notification_type, new.post_id, new.id from (
    select f.follower_id as u from follows f where f.followee_id = new.host_id
    union
    select pp.user_id from private_profiles pp where cid is not null and pp.vote_commune_id = cid
  ) s
  limit 200000;
  return new;
exception when others then
  raise warning 'permanence notifications skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists permanences_notify on permanences;
create trigger permanences_notify after insert on permanences for each row execute function trg_permanences_notify();

-- ---------------------------------------------------------------------------
-- 9. Context notes: once a note is shown, the author of the post and those who spread it are told
--    (no actor: notes stay anonymous)
-- ---------------------------------------------------------------------------
create or replace function trg_context_notes_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.status = 'utile' and old.status is distinct from 'utile'
     and not exists (select 1 from context_notes c where c.post_id = new.post_id and c.id <> new.id and c.status = 'utile') then
    insert into notifications (user_id, actor_id, type, post_id, ref_id)
    select u, null, 'context_note'::notification_type, new.post_id, new.id from (
      select author_id as u from posts where id = new.post_id
      union select user_id from likes where post_id = new.post_id
      union select user_id from reposts where post_id = new.post_id
    ) s
    where u is distinct from new.author_id
    limit 5000;
  end if;
  return new;
exception when others then
  raise warning 'context note notifications skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists context_notes_notify on context_notes;
create trigger context_notes_notify after update of status on context_notes for each row execute function trg_context_notes_notify();

-- ---------------------------------------------------------------------------
-- 10. Reactions to my messages: a push like any messaging app, no badge, not in the list
-- ---------------------------------------------------------------------------
create or replace function trg_message_reactions_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare sender uuid;
begin
  if tg_op = 'UPDATE' and old.emoji = new.emoji then return new; end if;
  select m.sender_id into sender from messages m where m.id = new.message_id and m.deleted_at is null;
  if sender is null or sender = new.user_id then return new; end if;
  if exists (select 1 from conversation_members cm where cm.conversation_id = new.conversation_id and cm.user_id = sender and cm.muted) then return new; end if;
  -- Changing one's mind (👍 then ❤️) does not ring twice.
  if exists (select 1 from notifications n where n.user_id = sender and n.actor_id = new.user_id and n.type = 'message_reaction'
             and n.ref_id = new.message_id and n.created_at > now() - interval '2 minutes') then
    return new;
  end if;
  insert into notifications (user_id, actor_id, type, ref_id, read_at)
  values (sender, new.user_id, 'message_reaction', new.message_id, now());
  return new;
exception when others then
  raise warning 'reaction notification skipped: %', sqlerrm;
  return new;
end $$;
drop trigger if exists message_reactions_notify on message_reactions;
create trigger message_reactions_notify after insert or update of emoji on message_reactions for each row execute function trg_message_reactions_notify();

-- ---------------------------------------------------------------------------
-- 11. Privileges
-- ---------------------------------------------------------------------------
revoke execute on function notif_options(uuid), member_communes(uuid), notif_push_ok(uuid, notification_type, uuid, uuid) from public, anon, authenticated;
grant execute on function notif_options(uuid), member_communes(uuid), notif_push_ok(uuid, notification_type, uuid, uuid) to service_role;
