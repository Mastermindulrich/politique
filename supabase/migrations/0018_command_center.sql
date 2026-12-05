-- 0018: owner command center (/controle), live view and rolling counters.
--
-- Privacy rule (Ulrich, 2026-12-05): the command center NEVER shows private message contents,
-- nor who wrote to whom, nor who called whom. Messages and calls are counted, nothing more:
--   * owner_dashboard() only returns totals for messages, conversations and calls;
--   * owner_activity() (the live feed) has no message or call events at all;
--   * call_stats stores no member id: a random call id, voice or video, times and how it ended.
--
-- Additive only: two new tables, four functions, a few indexes. Nothing existing is changed.
-- Everything reads through is_owner(): admins, moderators and members get "forbidden".

set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- Active members (DAU / WAU / MAU, "online now")
-- One row per member per day. The app pings at most every few minutes while a page is open.
-- ---------------------------------------------------------------------------
create table if not exists activity_days (
  user_id  uuid not null references profiles(id) on delete cascade,
  day      date not null default (now() at time zone 'utc')::date,
  first_at timestamptz not null default now(),
  last_at  timestamptz not null default now(),
  platform text not null default 'web' check (platform in ('web', 'ios', 'android')),
  primary key (user_id, day)
);
create index if not exists activity_days_day on activity_days(day);
create index if not exists activity_days_last on activity_days(last_at desc);
alter table activity_days enable row level security;
revoke all on activity_days from anon, authenticated;

create or replace function touch_activity(p_platform text default 'web') returns void
language plpgsql volatile security definer set search_path = politique, extensions, public as $$
begin
  if auth.uid() is null then return; end if;
  insert into activity_days (user_id, platform)
  values (auth.uid(), case when p_platform in ('ios', 'android') then p_platform else 'web' end)
  on conflict (user_id, day) do update
    set last_at = now(), platform = excluded.platform
    where activity_days.last_at < now() - interval '1 minute';
end $$;

-- ---------------------------------------------------------------------------
-- Call usage. No member ids on purpose: only counts and durations can come out of it.
-- Written by the server (service role) when a call starts and when it ends.
-- ---------------------------------------------------------------------------
create table if not exists call_stats (
  id          uuid primary key,
  video       boolean not null default false,
  started_at  timestamptz not null default now(),
  answered_at timestamptz,
  ended_at    timestamptz,
  duration_s  integer check (duration_s between 0 and 86400),
  outcome     text not null default 'ringing'
              check (outcome in ('ringing', 'answered', 'missed', 'declined', 'busy', 'cancelled', 'failed'))
);
create index if not exists call_stats_started on call_stats(started_at desc);
alter table call_stats enable row level security;
revoke all on call_stats from anon, authenticated;

-- Indexes so the "since" queries below stay cheap as the site grows.
create index if not exists messages_created on messages(created_at desc);
create index if not exists likes_created on likes(created_at desc);
create index if not exists reposts_created on reposts(created_at desc);
create index if not exists follows_created on follows(created_at desc);
create index if not exists posts_created_all on posts(created_at desc);
create index if not exists profiles_created on profiles(created_at desc);

-- ---------------------------------------------------------------------------
-- Every counter of the command center in one call.
-- ---------------------------------------------------------------------------
create or replace function owner_dashboard() returns jsonb
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare
  today date := (now() at time zone 'utc')::date;
  d1 timestamptz := now() - interval '1 day';
  d7 timestamptz := now() - interval '7 days';
begin
  if not is_owner() then raise exception 'forbidden'; end if;
  return jsonb_build_object(
    'at', now(),
    'people', jsonb_build_object(
      'members',   (select count(*) from profiles where deleted_at is null),
      'new_24h',   (select count(*) from profiles where deleted_at is null and created_at > d1),
      'new_7d',    (select count(*) from profiles where deleted_at is null and created_at > d7),
      'new_30d',   (select count(*) from profiles where deleted_at is null and created_at > now() - interval '30 days'),
      'online',    (select count(*) from activity_days where day >= today - 1 and last_at > now() - interval '10 minutes'),
      'dau',       (select count(distinct user_id) from activity_days where last_at > d1),
      'wau',       (select count(distinct user_id) from activity_days where day > today - 7),
      'mau',       (select count(distinct user_id) from activity_days where day > today - 30),
      'app_today', (select count(*) from activity_days where day = today and platform <> 'web'),
      'verified',  (select count(*) from profiles where deleted_at is null and verified),
      'suspended', (select count(*) from profiles where suspended_until > now()),
      'staff',     (select count(*) from profiles where deleted_at is null and (is_owner or is_admin or is_moderator)),
      'codes_24h', (select count(*) from auth_email_log where sent_at > d1)
    ),
    'content', jsonb_build_object(
      'posts',           (select count(*) from posts where deleted_at is null and kind <> 'reply'),
      'posts_24h',       (select count(*) from posts where deleted_at is null and kind <> 'reply' and created_at > d1),
      'replies',         (select count(*) from posts where deleted_at is null and kind = 'reply'),
      'replies_24h',     (select count(*) from posts where deleted_at is null and kind = 'reply' and created_at > d1),
      'likes',           (select count(*) from likes),
      'likes_24h',       (select count(*) from likes where created_at > d1),
      'reposts',         (select count(*) from reposts),
      'reposts_24h',     (select count(*) from reposts where created_at > d1),
      'follows',         (select count(*) from follows),
      'follows_24h',     (select count(*) from follows where created_at > d1),
      'bookmarks',       (select count(*) from bookmarks),
      'interpellations', (select count(*) from interpellations),
      'interpellations_24h', (select count(*) from interpellations where created_at > d1),
      'propositions',    (select count(*) from propositions),
      'propositions_24h',(select count(*) from propositions where created_at > d1),
      'barometer_7d',    (select count(*) from barometer_votes where created_at > d7)
    ),
    'moderation', jsonb_build_object(
      'open_reports',   (select count(*) from reports where status in ('open', 'reviewing')),
      'reports_24h',    (select count(*) from reports where created_at > d1),
      'pending_verifs', (select count(*) from verification_requests where status = 'pending'),
      'actions_7d',     (select count(*) from moderation_actions where created_at > d7),
      'hidden_posts',   (select count(*) from posts where is_hidden and deleted_at is null)
    ),
    'offices', jsonb_build_object(
      'total',    (select count(*) from officials),
      'accounts', (select count(*) from officials where profile_id is not null),
      'claimed',  (select count(*) from officials where claimed_at is not null)
    ),
    'push', jsonb_build_object(
      'devices', (select count(*) from push_subscriptions),
      'members', (select count(distinct user_id) from push_subscriptions),
      'ios',     (select count(*) from push_subscriptions where endpoint like 'https://native.invalid/ios/%'),
      'android', (select count(*) from push_subscriptions where endpoint like 'https://native.invalid/android/%'),
      'web',     (select count(*) from push_subscriptions where endpoint not like 'https://native.invalid/%')
    ),
    -- Totals only. No content, no names, no pairs.
    'messages', jsonb_build_object(
      'total',          (select count(*) from messages where deleted_at is null),
      'last_24h',       (select count(*) from messages where created_at > d1),
      'last_7d',        (select count(*) from messages where created_at > d7),
      'media_24h',      (select count(*) from messages where created_at > d1 and jsonb_array_length(media) > 0),
      'reactions_24h',  (select count(*) from message_reactions where created_at > d1),
      'senders_24h',    (select count(distinct sender_id) from messages where created_at > d1),
      'conversations',  (select count(*) from conversations),
      'active_conv_24h',(select count(*) from conversations where last_message_at > d1)
    ),
    'calls', (
      select jsonb_build_object(
        'total',       (select count(*) from call_stats),
        'live',        count(*) filter (where outcome = 'answered' and ended_at is null and answered_at > now() - interval '3 hours'),
        'last_24h',    count(*) filter (where started_at > d1),
        'last_7d',     count(*),
        'video_7d',    count(*) filter (where video),
        'voice_7d',    count(*) filter (where not video),
        'answered_7d', count(*) filter (where answered_at is not null),
        'missed_7d',   count(*) filter (where outcome in ('missed', 'declined', 'busy', 'cancelled')),
        'failed_7d',   count(*) filter (where outcome = 'failed'),
        'minutes_7d',  coalesce(round(sum(duration_s) / 60.0), 0),
        'avg_s_7d',    coalesce(round(avg(duration_s) filter (where duration_s > 0)), 0)
      ) from call_stats where started_at > d7
    ),
    'series', (
      select jsonb_agg(jsonb_build_object(
        'day', g.d,
        'signups',  (select count(*) from profiles where created_at >= g.d and created_at < g.d + 1),
        'posts',    (select count(*) from posts where created_at >= g.d and created_at < g.d + 1 and deleted_at is null),
        'messages', (select count(*) from messages where created_at >= g.d and created_at < g.d + 1),
        'calls',    (select count(*) from call_stats where started_at >= g.d and started_at < g.d + 1),
        'active',   (select count(*) from activity_days where day = g.d)
      ) order by g.d)
      from (select gs::date as d from generate_series((today - 13)::timestamp, today::timestamp, interval '1 day') gs) g
    )
  );
end $$;

-- ---------------------------------------------------------------------------
-- Live feed: what happened on the public side of the site since a moment.
-- Private messages and calls are deliberately absent.
-- ---------------------------------------------------------------------------
create or replace function owner_activity(since timestamptz default now() - interval '1 day', lim int default 60)
returns table (kind text, at timestamptz, actor_id uuid, actor_handle text, actor_name text, actor_avatar text,
               target_handle text, ref_id uuid, snippet text)
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare n int := least(greatest(coalesce(lim, 60), 1), 200);
begin
  if not is_owner() then raise exception 'forbidden'; end if;
  return query
  with ev as (
    (select 'signup'::text k, p.created_at t, p.id a, null::uuid tu, p.id r, null::text s
       from profiles p where p.created_at > since and p.deleted_at is null order by p.created_at desc limit n)
    union all
    (select p.kind::text, p.created_at, p.author_id, null, p.id, left(p.text, 140)
       from posts p where p.created_at > since and p.deleted_at is null order by p.created_at desc limit n)
    union all
    (select 'like', l.created_at, l.user_id, p.author_id, l.post_id, left(p.text, 90)
       from likes l join posts p on p.id = l.post_id where l.created_at > since order by l.created_at desc limit n)
    union all
    (select 'repost', r.created_at, r.user_id, p.author_id, r.post_id, left(p.text, 90)
       from reposts r join posts p on p.id = r.post_id where r.created_at > since order by r.created_at desc limit n)
    union all
    (select 'follow', f.created_at, f.follower_id, f.followee_id, f.followee_id, null
       from follows f where f.created_at > since order by f.created_at desc limit n)
    union all
    (select 'report', r.created_at, r.reporter_id, r.profile_id, r.id, r.reason::text
       from reports r where r.created_at > since and r.message_id is null order by r.created_at desc limit n)
    union all
    (select 'verification', v.created_at, v.user_id, null, v.id, v.requested_type::text
       from verification_requests v where v.created_at > since order by v.created_at desc limit n)
    union all
    (select 'interpellation', i.created_at, i.author_id, null, i.id, left(i.title, 140)
       from interpellations i where i.created_at > since order by i.created_at desc limit n)
    union all
    (select 'proposition', pr.created_at, pr.author_id, null, pr.id, left(pr.title, 140)
       from propositions pr where pr.created_at > since order by pr.created_at desc limit n)
    union all
    (select 'moderation', m.created_at, m.moderator_id, m.target_user_id, m.id, m.action::text
       from moderation_actions m where m.created_at > since order by m.created_at desc limit n)
    union all
    (select 'admin', g.created_at, g.actor_id, g.target_user_id, null, g.action
       from admin_log g where g.created_at > since order by g.created_at desc limit n)
  )
  select ev.k, ev.t, ev.a, pa.handle::text, pa.display_name, pa.avatar_url, pt.handle::text, ev.r, ev.s
  from ev
  left join profiles pa on pa.id = ev.a
  left join profiles pt on pt.id = ev.tu
  order by ev.t desc
  limit n;
end $$;

revoke all on function touch_activity(text), owner_dashboard(), owner_activity(timestamptz, int) from public, anon;
grant execute on function touch_activity(text), owner_dashboard(), owner_activity(timestamptz, int) to authenticated;
