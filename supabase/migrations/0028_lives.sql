-- 0028: live video ("En direct").
--
-- A member goes live from their phone and can bring up to three guests on screen with them.
-- The picture goes from each phone to Cloudflare Realtime (an SFU: one upload, copied to every
-- viewer), never through our servers. Each live is also a normal post, so it shows in feeds,
-- search and profiles and can be liked, reposted and reported like any post. While it is on,
-- the post opens the live room; afterwards it says it has ended.
--
-- What it adds:
--   * lives:          one row per live. The Cloudflare session and track names are readable by
--                     the server only (column grants): a viewer gets the picture through our
--                     server, which holds the Cloudflare key.
--   * live_guests:    who asked to come on screen, who was invited, who is on screen now.
--   * live_viewers:   who is watching right now (a keyed hash for visitors), for an honest
--                     viewer count. Rows vanish 75 s after the viewer leaves and when the live ends.
--   * live_messages:  the comments written in the live room. Written by the server only.
--   * live_usage:     megabytes sent to viewers per month (estimate), for the owner's monthly cap.
--   * posts.live_id:  the post that announces a live. Set once, by the live's author.
--   * notification type 'live' ("X est en direct"), category 'lives', on by default. At most
--                     one per author per follower every 30 minutes.
--   * site settings:  'lives' (on/off switch) and 'live_limits' (monthly cap, best quality).
--
-- Additive only: nothing existing is removed or renamed.
set search_path = politique, extensions, public;

alter type notification_type add value if not exists 'live';

-- ---------------------------------------------------------------------------
-- Lives
-- ---------------------------------------------------------------------------
create table if not exists lives (
  id              uuid primary key default gen_random_uuid(),
  author_id       uuid not null references profiles(id) on delete cascade,
  post_id         uuid unique references posts(id) on delete cascade,
  status          text not null default 'live' check (status in ('live', 'ended')),
  started_at      timestamptz not null default now(),
  ended_at        timestamptz,
  ended_by        text check (ended_by in ('author', 'owner', 'timeout', 'cap')),
  last_beat       timestamptz not null default now(),   -- the phone that streams says "still here" every 15 s
  viewers_now     integer not null default 0,
  viewers_peak    integer not null default 0,
  viewer_seconds  bigint not null default 0,
  lineup_version  integer not null default 1,           -- goes up each time someone comes on or leaves the screen
  -- Server only (no grant to members): where the picture is on Cloudflare.
  sfu_session     text not null,
  sfu_tracks      jsonb not null default '{}'::jsonb     -- {"video": "<track name>", "audio": "<track name>", "mids": {...}}
);
create index if not exists lives_on on lives (started_at desc) where status = 'live';
create index if not exists lives_author on lives (author_id, started_at desc);
-- One live at a time per member, whatever two phones ask at the same moment.
create unique index if not exists lives_one_per_author on lives (author_id) where status = 'live';

alter table lives enable row level security;
drop policy if exists lives_read on lives;
create policy lives_read on lives for select using (true);
revoke all on lives from anon, authenticated;
grant select (id, author_id, post_id, status, started_at, ended_at, ended_by, viewers_now, viewers_peak, lineup_version) on lives to anon, authenticated;
grant select, insert, update, delete on lives to service_role;

alter table posts add column if not exists live_id uuid unique references lives(id) on delete set null;

-- A live's post: only its author, only once, only a top-level public post.
create or replace function trg_posts_live_check() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.live_id is null then return new; end if;
  if tg_op = 'UPDATE' and old.live_id is not distinct from new.live_id then return new; end if;
  if tg_op = 'UPDATE' or new.kind <> 'post' or new.visibility <> 'public'
     or not exists (select 1 from lives l where l.id = new.live_id and l.author_id = new.author_id and l.post_id is null) then
    raise exception 'invalid live';
  end if;
  return new;
end $$;
drop trigger if exists posts_live_check on posts;
create trigger posts_live_check before insert or update of live_id on posts for each row execute function trg_posts_live_check();

-- Followers hear "X est en direct" instead of "X a publié".
create or replace function trg_posts_live_announce() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.live_id is null then return new; end if;
  update lives set post_id = new.id where id = new.live_id;
  insert into notifications (user_id, actor_id, type, post_id)
  select f.follower_id, new.author_id, 'live'::notification_type, new.id
  from follows f
  where f.followee_id = new.author_id
    -- One "is live" per author every 30 minutes: a live that drops and restarts does not ring twice.
    and not exists (select 1 from notifications n where n.user_id = f.follower_id and n.actor_id = new.author_id
                    and n.type = 'live' and n.created_at > now() - interval '30 minutes')
  limit 50000;
  return new;
end $$;
drop trigger if exists posts_live_announce on posts;
create trigger posts_live_announce after insert on posts for each row execute function trg_posts_live_announce();

-- The ordinary "a publié" notification stays quiet for a live's post (same body as 0004, one more condition).
create or replace function trg_posts_notify_followers() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.kind = 'post' and new.deleted_at is null and new.live_id is null then
    insert into notifications (user_id, actor_id, type, post_id)
    select f.follower_id, new.author_id, 'following_post'::notification_type, new.id
    from follows f
    where f.followee_id = new.author_id
      and not exists (select 1 from notifications n where n.user_id = f.follower_id and n.post_id = new.id)
    limit 50000;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Notification category "lives"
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
    when 'message' then 'messages'
    when 'interpellation_answer' then 'civic'
    when 'poll_end' then 'civic'
    when 'report_update' then 'civic'
    when 'alert' then 'alerts'
    when 'reminder' then 'reminders'
    when 'live' then 'lives'
    else 'account'
  end
$$;

-- ---------------------------------------------------------------------------
-- Guests: members on screen with the streamer
-- ---------------------------------------------------------------------------
create table if not exists live_guests (
  live_id     uuid not null references lives(id) on delete cascade,
  user_id     uuid not null references profiles(id) on delete cascade,
  -- requested: asked to come on screen. invited: the streamer said yes (or asked first).
  -- live: on screen. left: off screen again (by themselves, by the streamer, or lost).
  status      text not null check (status in ('requested', 'invited', 'live', 'left')),
  updated_at  timestamptz not null default now(),
  joined_at   timestamptz,
  seen_at     timestamptz,           -- the guest's phone says "still on screen" every 15 s
  -- Server only.
  sfu_session text,
  sfu_tracks  jsonb not null default '{}'::jsonb,
  primary key (live_id, user_id)
);
create index if not exists live_guests_on on live_guests (live_id) where status = 'live';
alter table live_guests enable row level security;
drop policy if exists live_guests_read on live_guests;
-- Everyone sees who is on screen; a request or an invitation is seen by its member and the streamer.
create policy live_guests_read on live_guests for select using (
  status = 'live' or user_id = auth.uid()
  or exists (select 1 from lives l where l.id = live_id and l.author_id = auth.uid())
);
revoke all on live_guests from anon, authenticated;
grant select (live_id, user_id, status, updated_at, joined_at) on live_guests to anon, authenticated;
grant select, insert, update, delete on live_guests to service_role;

-- ---------------------------------------------------------------------------
-- Who is watching now (server only)
-- ---------------------------------------------------------------------------
create table if not exists live_viewers (
  live_id   uuid not null references lives(id) on delete cascade,
  viewer    text not null,             -- a keyed one-way hash of the member id or the visitor's network
  user_id   uuid references profiles(id) on delete cascade,
  last_seen timestamptz not null default now(),
  primary key (live_id, viewer)
);
alter table live_viewers enable row level security;
revoke all on live_viewers from anon, authenticated;
grant select, insert, update, delete on live_viewers to service_role;

-- ---------------------------------------------------------------------------
-- Comments in the live room (server writes, everyone reads)
-- ---------------------------------------------------------------------------
create table if not exists live_messages (
  id         bigint generated always as identity primary key,
  live_id    uuid not null references lives(id) on delete cascade,
  user_id    uuid not null references profiles(id) on delete cascade,
  text       text not null check (char_length(text) between 1 and 200),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists live_messages_live on live_messages (live_id, id desc);
alter table live_messages enable row level security;
drop policy if exists live_messages_read on live_messages;
create policy live_messages_read on live_messages for select using (deleted_at is null);
revoke all on live_messages from anon, authenticated;
grant select on live_messages to anon, authenticated;
grant select, insert, update on live_messages to service_role;

-- ---------------------------------------------------------------------------
-- Monthly usage (an estimate of what Cloudflare bills: data sent to viewers)
-- ---------------------------------------------------------------------------
create table if not exists live_usage (
  month          date primary key,          -- first day of the month, UTC
  viewer_seconds bigint not null default 0,
  megabytes      bigint not null default 0,
  lives          integer not null default 0
);
alter table live_usage enable row level security;
revoke all on live_usage from anon, authenticated;
grant select, insert, update on live_usage to service_role;

-- A viewer's phone reports every 30 s that it is still watching. What is counted is the time
-- since its previous report (at most 90 s), so reporting more often adds nothing. The data sent
-- is estimated from who is on screen: one person in full quality (p_solo_kbps), or several, each
-- smaller (p_each_kbps). The people on screen are kept in the list (it shows they are still
-- there) but are not counted as viewers.
create or replace function live_watch(p_live uuid, p_viewer text, p_user uuid, p_solo_kbps int, p_each_kbps int) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare prev timestamptz; s int; faces int; kbps int; host uuid;
begin
  select author_id into host from lives where id = p_live and status = 'live';
  if host is null then return; end if;
  select last_seen into prev from live_viewers where live_id = p_live and viewer = left(p_viewer, 80);
  insert into live_viewers (live_id, viewer, user_id, last_seen) values (p_live, left(p_viewer, 80), p_user, now())
  on conflict (live_id, viewer) do update set last_seen = now(), user_id = excluded.user_id;
  if prev is null then return; end if;
  s := least(greatest(extract(epoch from (now() - prev))::int, 0), 90);
  if s = 0 then return; end if;
  select 1 + count(*) into faces from live_guests where live_id = p_live and status = 'live';
  if p_user is not null and (p_user = host or exists (select 1 from live_guests where live_id = p_live and user_id = p_user and status = 'live')) then
    -- Someone on screen receives the others, not themselves, and is not a viewer.
    kbps := (faces - 1) * least(greatest(p_each_kbps, 0), 20000);
  else
    kbps := case when faces = 1 then least(greatest(p_solo_kbps, 0), 20000) else faces * least(greatest(p_each_kbps, 0), 20000) end;
    update lives set viewer_seconds = viewer_seconds + s where id = p_live;
  end if;
  insert into live_usage (month, viewer_seconds, megabytes)
  values (date_trunc('month', now() at time zone 'utc')::date, s, ceil(s * kbps / 8000.0)::bigint)
  on conflict (month) do update set viewer_seconds = live_usage.viewer_seconds + excluded.viewer_seconds,
                                    megabytes = live_usage.megabytes + excluded.megabytes;
end $$;

-- Someone came on or left the screen: every phone in the room is told the new number.
create or replace function live_bump(p_live uuid) returns int
language sql security definer set search_path = politique, extensions, public as $$
  update lives set lineup_version = lineup_version + 1 where id = p_live returning lineup_version
$$;

-- The streamer's phone, every 15 s: still live. Counts who is watching (the people on screen
-- are not viewers) and tidies the room:
--   * a guest whose phone has not said "still on screen" for 45 s leaves the screen;
--   * an invitation nobody answered for 2 minutes is withdrawn (it was holding a place);
--   * a request from someone who is no longer watching is dropped from the streamer's list.
create or replace function live_host_beat(p_live uuid) returns jsonb
language plpgsql security definer set search_path = politique, extensions, public as $$
declare n int; v int; gone uuid[]; expired uuid[];
begin
  delete from live_viewers where live_id = p_live and last_seen < now() - interval '75 seconds';
  with g as (
    update live_guests set status = 'left', updated_at = now()
    where live_id = p_live and status = 'live' and coalesce(seen_at, joined_at) < now() - interval '45 seconds'
    returning user_id
  ) select coalesce(array_agg(user_id), '{}') into gone from g;
  with g as (
    update live_guests set status = 'left', updated_at = now()
    where live_id = p_live and status = 'invited' and updated_at < now() - interval '2 minutes'
    returning user_id
  ) select coalesce(array_agg(user_id), '{}') into expired from g;
  update live_guests g set status = 'left', updated_at = now()
  where g.live_id = p_live and g.status = 'requested' and g.updated_at < now() - interval '90 seconds'
    and not exists (select 1 from live_viewers w where w.live_id = p_live and w.user_id = g.user_id);
  select count(*) into n from live_viewers w
  where w.live_id = p_live
    and (w.user_id is null or (w.user_id <> (select author_id from lives where id = p_live)
         and not exists (select 1 from live_guests g where g.live_id = p_live and g.user_id = w.user_id and g.status = 'live')));
  update lives set last_beat = now(), viewers_now = n, viewers_peak = greatest(viewers_peak, n),
                   lineup_version = lineup_version + (case when cardinality(gone) > 0 then 1 else 0 end)
  where id = p_live and status = 'live'
  returning lineup_version into v;
  return jsonb_build_object('viewers', n, 'version', v, 'gone', to_jsonb(gone), 'expired', to_jsonb(expired));
end $$;

-- Lives whose phone stopped saying "still here" for 60 s are over (network lost, app killed).
create or replace function lives_sweep() returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  update lives set status = 'ended', ended_at = last_beat, ended_by = 'timeout', viewers_now = 0
  where status = 'live' and last_beat < now() - interval '60 seconds';
  delete from live_viewers w using lives l where l.id = w.live_id and l.status = 'ended';
  update live_guests g set status = 'left', updated_at = now() from lives l
  where l.id = g.live_id and l.status = 'ended' and g.status <> 'left';
end $$;

revoke execute on function live_watch(uuid, text, uuid, int, int), live_bump(uuid), live_host_beat(uuid), lives_sweep() from public, anon, authenticated;
grant execute on function live_watch(uuid, text, uuid, int, int), live_bump(uuid), live_host_beat(uuid), lives_sweep() to service_role;

-- The server writes "live stopped by staff" to the control center's log.
grant select, insert on admin_log to service_role;

-- ---------------------------------------------------------------------------
-- Switches in the control center
-- ---------------------------------------------------------------------------
insert into site_settings (key, value) values
  ('lives', 'true'),
  ('live_limits', '{"monthly_gb": 900, "max_height": 1080}')
on conflict (key) do nothing;

-- Same body as 0021, with two more keys.
create or replace function owner_set_setting(k text, v jsonb) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if not is_owner() then raise exception 'forbidden'; end if;
  if k not in ('signups_open','posting','interactions','messages','interpellations','promises','ideas','barometer',
               'media_uploads','verification_requests','maintenance','announcement','app_update','lives','live_limits') then raise exception 'invalid'; end if;
  if k = 'announcement' then
    if jsonb_typeof(v) <> 'object' or length(coalesce(v->>'fr','')) > 280 or length(coalesce(v->>'en','')) > 280
       or coalesce(v->>'tone','info') not in ('info','warning') then raise exception 'invalid'; end if;
  elsif k = 'app_update' then
    if jsonb_typeof(v) <> 'object'
       or jsonb_typeof(coalesce(v->'ios_min', '0'::jsonb)) <> 'number'
       or jsonb_typeof(coalesce(v->'android_min', '0'::jsonb)) <> 'number'
       or length(coalesce(v->>'ios_url','')) > 300 or length(coalesce(v->>'android_url','')) > 300
       then raise exception 'invalid'; end if;
  elsif k = 'live_limits' then
    if jsonb_typeof(v) <> 'object'
       or jsonb_typeof(coalesce(v->'monthly_gb', '0'::jsonb)) <> 'number'
       or jsonb_typeof(coalesce(v->'max_height', '1080'::jsonb)) <> 'number'
       or coalesce((v->>'max_height')::numeric, 1080) not in (720, 1080)
       then raise exception 'invalid'; end if;
  elsif jsonb_typeof(v) <> 'boolean' then raise exception 'invalid';
  end if;
  insert into site_settings (key, value, updated_at, updated_by) values (k, v, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  insert into admin_log (actor_id, action, details) values (auth.uid(), 'setting', jsonb_build_object('key', k, 'value', v));
end $$;
