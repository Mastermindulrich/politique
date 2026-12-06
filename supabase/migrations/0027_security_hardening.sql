-- POLITIQUE: security hardening after the end-to-end review of 6 December 2026.
--
-- Every table already had row-level security and the private ones already refused visitors.
-- This closes what the review found around them. Safe to run twice.
--
--   1. Who blocked whom stays private: is_blocked_between() only answers about the caller.
--   2. Views are counted once per member and post (per 6 hours); a visitor's script can no
--      longer inflate them, nor weigh on the ranking that reads them.
--   3. Search, trends and suggestions return at most 50 rows whatever is asked.
--   4. A blocked person can no longer write in the one-to-one conversation that existed
--      before the block (both ways, as on X and WhatsApp). Groups are not concerned.
--   5. Photos and links: a profile photo, a banner, a post's media and an idea's photo can only
--      be files stored in POLITIQUE's own storage; a profile's website is a plain http(s) link;
--      source links are http(s). Nobody can make members' phones fetch a file elsewhere.
--   6. Notification addresses: only the push services of browsers and phones, 20 devices per
--      member at most.
--   7. A counter for the server's own rate limits (sign-in codes, public endpoints), keyed by a
--      one-way hash: no IP address is stored.
--   8. The "read receipts" switch in Settings can be saved (the column grant was missing).
--   9. Files of the public media bucket can be opened by their link, but the list of files is
--      only visible to their owner.
--  10. Functions: internal ones are no longer callable through the public API; member-only
--      ones are closed to visitors.
--
-- "Untrusted" below means a request made with a visitor's or a member's key (see 0012).
-- SQL run by the project itself (SQL editor, migrations, the server's service key) is not
-- limited by the checks of sections 1 and 5.

set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- 1. Blocks stay private
-- ---------------------------------------------------------------------------
-- The function is used by policies (posts, follows) and by other functions, always with the
-- caller as one of the two people. Asked directly about two other people, it says "no".
-- Triggers (the database's own work) and the server keep the full answer.
create or replace function politique.is_blocked_between(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select case
    when auth.uid() is distinct from a and auth.uid() is distinct from b
         and pg_trigger_depth() = 0 and is_untrusted() then false
    else exists (
      select 1 from blocks where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a))
  end
$$;

-- ---------------------------------------------------------------------------
-- 2. Views: once per member and post, every 6 hours
-- ---------------------------------------------------------------------------
create or replace function politique.record_views(ids uuid[]) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  -- Visitors are not counted: nothing tells two visitors apart, so anyone could add views.
  if me is null or ids is null then return; end if;
  ids := ids[1:50];
  with seen as (
    insert into post_impressions (user_id, post_id)
    select me, p.id from posts p where p.id = any(ids) and p.deleted_at is null
    on conflict (user_id, post_id) do update set seen_at = now()
      where post_impressions.seen_at < now() - interval '6 hours'
    returning post_id
  )
  update posts set view_count = view_count + 1 where id in (select post_id from seen);
  if random() < 0.05 then
    delete from post_impressions where user_id = me and seen_at < now() - interval '30 days';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Lists have a ceiling
-- ---------------------------------------------------------------------------
create or replace function politique.search_posts(q text, lim int default 30) returns setof politique.posts
language sql stable security definer set search_path = politique, extensions, public as $$
  select p.* from posts p
  where p.deleted_at is null and p.is_hidden = false and p.visibility = 'public'
    and p.search @@ websearch_to_tsquery('french', f_unaccent(left(q, 200)))
  order by ts_rank(p.search, websearch_to_tsquery('french', f_unaccent(left(q, 200)))) desc, p.created_at desc
  limit least(greatest(coalesce(lim, 30), 1), 50)
$$;

create or replace function politique.trending_hashtags(cid smallint default null, lim int default 10)
returns table (tag citext, posts_24h bigint, posts_total int)
language sql stable security definer set search_path = politique, extensions, public as $$
  select ph.tag, count(*) as posts_24h, h.posts_count
  from post_hashtags ph join hashtags h on h.tag = ph.tag
  where ph.created_at > now() - interval '24 hours' and (cid is null or ph.commune_id = cid)
  group by ph.tag, h.posts_count, h.last_used_at
  order by posts_24h desc, h.last_used_at desc
  limit least(greatest(coalesce(lim, 10), 1), 50)
$$;

create or replace function politique.suggested_profiles(lim int default 6) returns setof politique.profiles
language sql stable security definer set search_path = politique, extensions, public as $$
  select p.* from profiles p
  where p.id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
    and p.deleted_at is null and p.suspended_until is null
    and not exists (select 1 from follows f where f.follower_id = auth.uid() and f.followee_id = p.id)
    and not is_blocked_between(auth.uid(), p.id)
  order by (p.id in (select profile_id from my_officials() where profile_id is not null)) desc,
           p.verified desc, p.followers_count desc
  limit least(greatest(coalesce(lim, 6), 1), 50)
$$;

-- ---------------------------------------------------------------------------
-- 4. Blocked: no more messages in the conversation that already existed
-- ---------------------------------------------------------------------------
-- get_or_create_dm() already refuses to open a conversation across a block; the conversation
-- opened before the block stayed writable. True when the caller may write in `cid`.
create or replace function politique.dm_open(cid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select not exists (
    select 1
      from conversations c
      join conversation_members o on o.conversation_id = c.id and o.user_id <> auth.uid()
      join blocks b on (b.blocker_id = auth.uid() and b.blocked_id = o.user_id)
                    or (b.blocker_id = o.user_id and b.blocked_id = auth.uid())
     where c.id = cid and not c.is_group)
$$;
revoke execute on function politique.dm_open(uuid) from public, anon;
grant execute on function politique.dm_open(uuid) to authenticated, service_role;

drop policy if exists messages_not_blocked on politique.messages;
create policy messages_not_blocked on politique.messages as restrictive for insert to authenticated
  with check (politique.dm_open(conversation_id));

-- A conversation is opened with a member who exists; a suspended member opens none.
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
    insert into conversations (is_group, created_by) values (false, me) returning id into cid;
    insert into conversation_members (conversation_id, user_id) values (cid, me), (cid, other);
  end if;
  return cid;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Photos and links come from POLITIQUE's own storage
-- ---------------------------------------------------------------------------
-- The public address of the media bucket. A photo shown to members is only ever fetched from
-- here: a file hosted elsewhere would tell its host who looked at it, from which IP address.
-- (A local stack with another address redefines this one function.)
create or replace function politique.media_base() returns text
language sql immutable set search_path = politique, extensions, public as $$
  select 'https://jkkuzpqhyoynvbysjhkb.supabase.co/storage/v1/object/public/politique-media/'::text
$$;

-- A file of the media bucket: <folder>/<name>, plain characters, nothing that walks out of it.
create or replace function politique.is_site_media(u text) returns boolean
language sql immutable set search_path = politique, extensions, public as $$
  select u is not null and length(u) <= 400
     and left(u, length(media_base())) = media_base()
     and substr(u, length(media_base()) + 1) ~ '^[A-Za-z0-9_-]+(/[A-Za-z0-9._-]+)+$'
     and u !~ '\.\.'
$$;

create or replace function politique.post_media_ok(media jsonb) returns boolean
language sql immutable set search_path = politique, extensions, public as $$
  select media is null or (
    jsonb_typeof(media) = 'array' and jsonb_array_length(media) <= 4
    and not exists (
      select 1 from jsonb_array_elements(media) m
      where jsonb_typeof(m) <> 'object'
         or coalesce(m->>'type', '') not in ('image', 'video')
         or not is_site_media(m->>'url')
         or (m ? 'poster' and not is_site_media(m->>'poster'))
         or length(coalesce(m->>'alt', '')) > 400))
$$;
grant execute on function politique.media_base(), politique.is_site_media(text), politique.post_media_ok(jsonb)
  to anon, authenticated, service_role;

-- Profile photo and banner: a file of the bucket. Website: a plain link, https:// added when
-- the scheme is missing. A value that does not change is left alone.
create or replace function politique.trg_profiles_urls() returns trigger
language plpgsql set search_path = politique, extensions, public as $$
begin
  if not is_untrusted() then return new; end if;
  if new.avatar_url = '' then new.avatar_url := null; end if;
  if new.banner_url = '' then new.banner_url := null; end if;
  if new.avatar_url is not null and (tg_op = 'INSERT' or new.avatar_url is distinct from old.avatar_url)
     and not is_site_media(new.avatar_url) then
    raise exception 'invalid_image' using errcode = 'P0001';
  end if;
  if new.banner_url is not null and (tg_op = 'INSERT' or new.banner_url is distinct from old.banner_url)
     and not is_site_media(new.banner_url) then
    raise exception 'invalid_image' using errcode = 'P0001';
  end if;
  if new.website is not null and (tg_op = 'INSERT' or new.website is distinct from old.website) then
    new.website := btrim(new.website);
    if new.website = '' then
      new.website := null;
    else
      if new.website !~* '^https?://' then new.website := 'https://' || new.website; end if;
      if char_length(new.website) > 200 or new.website !~* '^https?://[^[:space:]<>"''\\]+$' then
        raise exception 'invalid_website' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists profiles_urls on politique.profiles;
create trigger profiles_urls before insert or update of avatar_url, banner_url, website on politique.profiles
  for each row execute function politique.trg_profiles_urls();

create or replace function politique.trg_posts_media() returns trigger
language plpgsql set search_path = politique, extensions, public as $$
begin
  if is_untrusted() and not post_media_ok(new.media) then
    raise exception 'invalid_media' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists posts_media on politique.posts;
create trigger posts_media before insert or update of media on politique.posts
  for each row execute function politique.trg_posts_media();

create or replace function politique.trg_propositions_photo() returns trigger
language plpgsql set search_path = politique, extensions, public as $$
begin
  if new.photo_url = '' then new.photo_url := null; end if;
  if is_untrusted() and new.photo_url is not null and not is_site_media(new.photo_url) then
    raise exception 'invalid_image' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists propositions_photo on politique.propositions;
create trigger propositions_photo before insert or update of photo_url on politique.propositions
  for each row execute function politique.trg_propositions_photo();

-- Source links are web links (no row holds anything else today).
alter table politique.promises drop constraint if exists promises_source_url_http;
alter table politique.promises add constraint promises_source_url_http
  check (source_url is null or (source_url ~* '^https?://[^[:space:]<>"]+$' and char_length(source_url) <= 500));
alter table politique.promise_updates drop constraint if exists promise_updates_source_url_http;
alter table politique.promise_updates add constraint promise_updates_source_url_http
  check (source_url is null or (source_url ~* '^https?://[^[:space:]<>"]+$' and char_length(source_url) <= 500));
alter table politique.post_labels drop constraint if exists post_labels_source_url_http;
alter table politique.post_labels add constraint post_labels_source_url_http
  check (source_url is null or (source_url ~* '^https?://[^[:space:]<>"]+$' and char_length(source_url) <= 500));

-- ---------------------------------------------------------------------------
-- 6. Notification addresses
-- ---------------------------------------------------------------------------
-- The server posts each notification to the address a browser registered. Only the push
-- services of browsers and phones are accepted, so it can never be pointed at another machine.
create or replace function politique.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null or not exists (select 1 from profiles where id = me) then
    raise exception 'not a member';
  end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or length(p_p256dh) > 200 or length(p_auth) > 100 then
    raise exception 'invalid subscription';
  end if;
  if p_endpoint !~ ('^https://(fcm\.googleapis\.com|android\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com'
                 || '|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com|native\.invalid)/') then
    raise exception 'invalid subscription';
  end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (me, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, created_at = now();
  -- The 20 most recent devices of a member; older ones are dropped.
  delete from push_subscriptions
   where user_id = me
     and endpoint in (select endpoint from push_subscriptions where user_id = me order by created_at desc offset 20);
end $$;

-- ---------------------------------------------------------------------------
-- 7. The server's rate limits
-- ---------------------------------------------------------------------------
-- One row per key and time window. The key is a one-way hash made by the server
-- (lib/rate-limit.ts): the table holds no IP address, e-mail address or account.
create table if not exists politique.rate_buckets (
  k      text        not null,
  bucket timestamptz not null,
  n      integer     not null default 1,
  primary key (k, bucket)
);
create index if not exists rate_buckets_bucket_idx on politique.rate_buckets (bucket);
alter table politique.rate_buckets enable row level security;
revoke all on politique.rate_buckets from public, anon, authenticated;
grant all on politique.rate_buckets to service_role;

-- Counts one more use of `p_key` in the current window of `p_window_s` seconds.
-- True while the count is within `p_max`. The server only.
create or replace function politique.rate_hit(p_key text, p_max integer, p_window_s integer) returns boolean
language plpgsql security definer set search_path = politique, extensions, public as $$
declare w integer := greatest(coalesce(p_window_s, 60), 1);
        b timestamptz := to_timestamp(floor(extract(epoch from now()) / w) * w);
        c integer;
begin
  insert into rate_buckets (k, bucket, n) values (left(p_key, 200), b, 1)
  on conflict (k, bucket) do update set n = rate_buckets.n + 1
  returning n into c;
  if random() < 0.02 then
    delete from rate_buckets where bucket < now() - interval '2 days';
  end if;
  return c <= p_max;
end $$;
revoke execute on function politique.rate_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function politique.rate_hit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 8. The "read receipts" switch can be saved
-- ---------------------------------------------------------------------------
grant update (read_receipts) on politique.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 9. The media bucket: files open by their link, the list stays with the owner
-- ---------------------------------------------------------------------------
-- A public bucket serves a file to whoever has its link without any policy. The earlier
-- policy also let anyone list every file of every member through the storage API.
drop policy if exists politique_media_read on storage.objects;
create policy politique_media_read on storage.objects for select using (
  bucket_id = 'politique-media'
  and ((storage.foldername(name))[1] = (select auth.uid())::text or (select politique.is_admin())));

-- ---------------------------------------------------------------------------
-- 10. Functions: who may call what through the API
-- ---------------------------------------------------------------------------
-- Trigger functions are run by the database when a row changes; nobody needs to call them.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'politique' and p.prorettype = 'trigger'::regtype
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

-- Member-only actions are closed to visitors (each already checked who was asking).
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'politique'
       and p.proname in ('mod_notify', 'mod_suspend', 'review_verification', 'get_or_create_dm', 'join_politique',
                         'hide_reply', 'set_reply_policy', 'follow_pack', 'mark_notifications_read')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- The reminders job is run by the server's daily task only.
revoke execute on function politique.send_document_reminders() from public, anon, authenticated;
grant execute on function politique.send_document_reminders() to service_role;
