-- Office accounts the X way (Ulrich, 2026-12-14: "let's do the x system").
--
-- 1. Collaborateurs. An office account ("compte de fonction", officials.profile_id) can invite
--    members to work on it with their own login, as X's Delegate does: an "admin" also manages
--    the team, a "contributeur" publishes, answers and edits the commune page. Nobody ever
--    shares the office's sign-in code. The mayor's linked personal account
--    (officials.personal_profile_id) is part of the team by right, as its holder.
--
--    How it works: the app sends the header `x-pq-act: <official id>` with the member's own
--    session. PostgREST runs politique.pre_request() before every request; when the header is
--    there and the member really is on that office's team, the request runs as the office
--    account (auth.uid() is the office), with `act_by` (the real member), `act_official` and
--    `act_role` added to the claims. Every policy, trigger and function then works unchanged,
--    and the member's access ends the moment they are removed: it is checked on every request.
--    The office's login, devices, notifications settings and voting place stay out of reach.
--
-- 2. Handover ("passation"). When the office changes hands, the previous holder's posts are
--    archived under their term (office_terms), the way X moved @POTUS's posts to
--    @POTUS46Archive: they leave the office's profile and stay readable in its archives. The
--    team and the personal link are cleared, every device signed in to the office is signed
--    out, and logins added with Google or Apple are removed. The followers stay with the office.
set search_path = politique, extensions, public;

alter type notification_type add value if not exists 'office_team';

-- ---------------------------------------------------------------------------
-- Who is acting
-- ---------------------------------------------------------------------------
-- The member behind a request made as an office account, or null.
create or replace function acting_by() returns uuid
language sql stable set search_path = politique, extensions, public as $$
  select nullif(auth.jwt() ->> 'act_by', '')::uuid
$$;

-- The person making the request: the member acting for an office, else the signed-in account.
create or replace function real_uid() returns uuid
language sql stable set search_path = politique, extensions, public as $$
  select coalesce(nullif(auth.jwt() ->> 'act_by', '')::uuid, auth.uid())
$$;

create or replace function acting_role() returns text
language sql stable set search_path = politique, extensions, public as $$
  select nullif(auth.jwt() ->> 'act_role', '')
$$;

grant execute on function acting_by() to anon, authenticated, service_role;
grant execute on function real_uid() to anon, authenticated, service_role;
grant execute on function acting_role() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The team
-- ---------------------------------------------------------------------------
create table if not exists office_members (
  official_id   uuid not null references officials(id) on delete cascade,
  profile_id    uuid not null references profiles(id) on delete cascade,
  role          text not null default 'contributeur' check (role in ('admin', 'contributeur')),
  invited_by    uuid references profiles(id) on delete set null,
  invited_at    timestamptz not null default now(),
  accepted_at   timestamptz,
  last_acted_at timestamptz,
  primary key (official_id, profile_id)
);
create index if not exists office_members_profile on office_members(profile_id);

-- What the team did as the office, for the office and its team (never shown publicly).
create table if not exists office_log (
  id          bigint generated always as identity primary key,
  official_id uuid not null references officials(id) on delete cascade,
  actor_id    uuid references profiles(id) on delete set null,
  action      text not null,
  ref_id      text,
  created_at  timestamptz not null default now()
);
create index if not exists office_log_official on office_log(official_id, created_at desc);

-- Previous holders' terms, and the posts made during them.
create table if not exists office_terms (
  id          uuid primary key default gen_random_uuid(),
  official_id uuid not null references officials(id) on delete cascade,
  profile_id  uuid references profiles(id) on delete set null,
  holder_name text not null,
  started_at  timestamptz,
  ended_at    timestamptz not null default now(),
  posts_count integer not null default 0,
  created_by  uuid references profiles(id) on delete set null
);
create index if not exists office_terms_profile on office_terms(profile_id, ended_at desc);

alter table posts add column if not exists office_term_id uuid references office_terms(id) on delete set null;
create index if not exists posts_office_term on posts(office_term_id, created_at desc) where office_term_id is not null;

alter table office_members enable row level security;
alter table office_log enable row level security;
alter table office_terms enable row level security;

-- The office account itself (signed in to it directly, not through a member).
create or replace function is_office_login(oid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select auth.uid() is not null and acting_by() is null
     and exists (select 1 from officials where id = oid and profile_id = auth.uid())
$$;

-- May manage the team: the office's own login, its holder's personal account, an accepted
-- admin of the team, or the site's owner and admins (support, handover).
create or replace function office_manager(oid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select real_uid() is not null and (
    is_office_login(oid)
    or exists (select 1 from officials where id = oid and personal_profile_id = real_uid() and profile_id is not null)
    or exists (select 1 from office_members where official_id = oid and profile_id = real_uid() and role = 'admin' and accepted_at is not null)
    or (acting_by() is null and is_admin())
  )
$$;

-- Sees the team and its log: the managers and every accepted member.
create or replace function office_insider(oid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select office_manager(oid)
      or exists (select 1 from office_members where official_id = oid and profile_id = real_uid() and accepted_at is not null)
$$;

grant execute on function is_office_login(uuid) to authenticated;
grant execute on function office_manager(uuid) to authenticated;
grant execute on function office_insider(uuid) to authenticated;

drop policy if exists office_members_read on office_members;
create policy office_members_read on office_members for select
  using (profile_id = real_uid() or office_insider(official_id));
drop policy if exists office_log_read on office_log;
create policy office_log_read on office_log for select using (office_insider(official_id));
-- Terms are public: the archive is a public record, like an archived X account.
drop policy if exists office_terms_read on office_terms;
create policy office_terms_read on office_terms for select using (true);

revoke all on office_members, office_log, office_terms from anon, authenticated;
grant select on office_members, office_log to authenticated;
grant select on office_terms to anon, authenticated;
grant all on office_members, office_log, office_terms to service_role;

-- ---------------------------------------------------------------------------
-- Acting as the office: checked on every API request
-- ---------------------------------------------------------------------------
-- The role a member holds on an office's team, or null. The holder's personal account is 'titulaire'.
create or replace function office_role_of(oid uuid, pid uuid) returns text
language sql stable security definer set search_path = politique, extensions, public as $$
  select coalesce(
    (select 'titulaire' from officials where id = oid and personal_profile_id = pid and profile_id is not null and not vacant),
    (select role from office_members where official_id = oid and profile_id = pid and accepted_at is not null)
  )
$$;
revoke execute on function office_role_of(uuid, uuid) from public, anon, authenticated;

create or replace function politique.pre_request() returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare
  hdr text;
  claims jsonb;
  me uuid;
  oid uuid;
  office uuid;
  role text;
begin
  -- Most requests (and every request of the other site sharing this database) stop here.
  hdr := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-pq-act';
  if hdr is null or hdr = '' then return; end if;

  claims := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  if claims ->> 'role' is distinct from 'authenticated' or claims ? 'act_by' then
    raise sqlstate 'PT403' using message = 'office_access_denied';
  end if;
  if hdr !~ '^[0-9a-fA-F-]{36}$' or (claims ->> 'sub') !~ '^[0-9a-fA-F-]{36}$' then
    raise sqlstate 'PT403' using message = 'office_access_denied';
  end if;
  me := (claims ->> 'sub')::uuid;
  oid := hdr::uuid;

  -- The office's account: claimed, and never one with powers over the site.
  select o.profile_id into office
    from officials o join profiles p on p.id = o.profile_id
   where o.id = oid and p.deleted_at is null and not p.is_admin and not p.is_owner and not p.is_moderator;
  -- The member: on the team, and in good standing.
  role := office_role_of(oid, me);
  if office is null or office = me or role is null
     or not exists (select 1 from profiles where id = me and deleted_at is null and (suspended_until is null or suspended_until < now())) then
    raise sqlstate 'PT403' using message = 'office_access_revoked';
  end if;

  perform set_config('request.jwt.claims', (claims || jsonb_build_object(
    'sub', office, 'act_by', me, 'act_official', oid, 'act_role', role, 'email', '', 'phone', ''))::text, true);
  perform set_config('request.jwt.claim.sub', office::text, true);
end $$;
revoke execute on function politique.pre_request() from public;
grant execute on function politique.pre_request() to anon, authenticated, service_role;

-- PostgREST calls it before each request. If the shared database already has a pre-request
-- function (set for the other site), stop: the two must be chained by hand.
do $$
declare cur text;
begin
  select split_part(c, '=', 2) into cur
    from pg_roles r, unnest(coalesce(r.rolconfig, '{}')) c
   where r.rolname = 'authenticator' and c like 'pgrst.db_pre_request=%';
  if cur is not null and cur <> 'politique.pre_request' then
    raise exception 'authenticator already has pgrst.db_pre_request = %, chain it with politique.pre_request by hand', cur;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'alter role authenticator set pgrst.db_pre_request = ''politique.pre_request''';
    perform pg_notify('pgrst', 'reload config');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- What a member acting for an office may not touch
-- ---------------------------------------------------------------------------
-- The office's voting place, phone, notification settings, devices and verification stay with
-- the office's own login. Restrictive policies: they add to the existing ones.
do $$
declare t text;
begin
  foreach t in array array['private_profiles', 'notification_prefs', 'verification_requests', 'document_reminders'] loop
    if to_regclass('politique.' || t) is not null then
      execute format('drop policy if exists %I on %I', 'no_acting_' || t, t);
      execute format('drop policy if exists %I on %I', 'no_acting_ins_' || t, t);
      execute format('drop policy if exists %I on %I', 'no_acting_upd_' || t, t);
      execute format('drop policy if exists %I on %I', 'no_acting_del_' || t, t);
      execute format('create policy %I on %I as restrictive for insert to authenticated with check (acting_by() is null)', 'no_acting_ins_' || t, t);
      execute format('create policy %I on %I as restrictive for update to authenticated using (acting_by() is null)', 'no_acting_upd_' || t, t);
      execute format('create policy %I on %I as restrictive for delete to authenticated using (acting_by() is null)', 'no_acting_del_' || t, t);
    end if;
  end loop;
end $$;

-- The office's profile: a contributor changes nothing on it; an admin may change its name,
-- bio, pictures and website, never its handle or its settings. Counters kept by triggers are
-- not concerned (they are not the first statement).
create or replace function trg_profiles_acting() returns trigger
language plpgsql set search_path = politique, extensions, public as $$
begin
  if acting_by() is null or pg_trigger_depth() > 1 then return new; end if;
  -- Nobody acting for the office changes its handle or its settings.
  if new.handle is distinct from old.handle or new.lang is distinct from old.lang
     or new.theme is distinct from old.theme or new.low_data is distinct from old.low_data
     or new.read_receipts is distinct from old.read_receipts
     or new.shown_commune_id is distinct from old.shown_commune_id
     or new.onboarded_at is distinct from old.onboarded_at then
    raise exception 'office_profile_locked' using errcode = '42501';
  end if;
  -- Its name, bio, pictures and website: admins and the holder only.
  if acting_role() not in ('admin', 'titulaire') and (
       new.display_name is distinct from old.display_name or new.bio is distinct from old.bio
       or new.avatar_url is distinct from old.avatar_url or new.banner_url is distinct from old.banner_url
       or new.website is distinct from old.website) then
    raise exception 'office_profile_locked' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists profiles_acting on profiles;
create trigger profiles_acting before update on profiles for each row execute function trg_profiles_acting();

-- A phone or browser used by a member acting for an office stays registered to that member:
-- the office's notifications never move to it.
create or replace function politique.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if acting_by() is not null then return; end if;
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
  delete from push_subscriptions
   where user_id = me
     and endpoint in (select endpoint from push_subscriptions where user_id = me order by created_at desc offset 20);
end $$;

-- ---------------------------------------------------------------------------
-- The team's log
-- ---------------------------------------------------------------------------
create or replace function trg_office_log() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare by_ uuid := acting_by(); oid uuid := nullif(auth.jwt() ->> 'act_official', '')::uuid; row_ jsonb;
begin
  if by_ is null or oid is null then return null; end if;
  -- Only what a person did: a like, a view or a reply moves a counter on someone else's row, and
  -- the server fills a link preview after a post. Those are not "edited a post".
  if tg_op = 'UPDATE' and (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(to_jsonb(new)) where key !~ '_count$' and key not in ('updated_at', 'search', 'link'))
                        = (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(to_jsonb(old)) where key !~ '_count$' and key not in ('updated_at', 'search', 'link')) then
    return null;
  end if;
  row_ := to_jsonb(coalesce(new, old));
  insert into office_log (official_id, actor_id, action, ref_id)
  values (oid, by_, tg_table_name || ':' || lower(tg_op), coalesce(row_ ->> 'id', row_ ->> 'commune_id'));
  update office_members set last_acted_at = now() where official_id = oid and profile_id = by_;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['posts', 'messages', 'commune_showcases', 'interpellations', 'promises', 'promise_updates', 'permanences', 'propositions', 'lives'] loop
    if to_regclass('politique.' || t) is not null then
      execute format('drop trigger if exists office_log on %I', t);
      execute format('create trigger office_log after insert or update or delete on %I for each row execute function trg_office_log()', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Managing the team
-- ---------------------------------------------------------------------------
-- plpgsql: the new enum value cannot be used by a statement checked in this same migration.
create or replace function office_notify(target uuid, oid uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  insert into notifications (user_id, actor_id, type, ref_id)
  select target, o.profile_id, 'office_team'::notification_type, oid from officials o where o.id = oid and o.profile_id is not null;
end $$;
revoke execute on function office_notify(uuid, uuid) from public, anon, authenticated;

create or replace function invite_office_member(oid uuid, member_handle text, member_role text default 'contributeur') returns uuid
language plpgsql security definer set search_path = politique, extensions, public as $$
declare o officials%rowtype; target uuid;
begin
  if not office_manager(oid) then raise exception 'forbidden' using errcode = '42501'; end if;
  if member_role not in ('admin', 'contributeur') then raise exception 'invalid_role'; end if;
  select * into o from officials where id = oid;
  if o.profile_id is null then raise exception 'office_not_claimed'; end if;
  select id into target from profiles
   where lower(handle) = lower(ltrim(trim(member_handle), '@')) and deleted_at is null
     and (suspended_until is null or suspended_until < now());
  if target is null then raise exception 'member_not_found'; end if;
  if target = o.profile_id or target = o.personal_profile_id then raise exception 'already_holder'; end if;
  if exists (select 1 from officials where profile_id = target) then raise exception 'is_office_account'; end if;
  if exists (select 1 from office_members where official_id = oid and profile_id = target) then raise exception 'already_invited'; end if;
  if (select count(*) from office_members where official_id = oid) >= 25 then raise exception 'team_full'; end if;
  insert into office_members (official_id, profile_id, role, invited_by) values (oid, target, member_role, real_uid());
  perform office_notify(target, oid);
  insert into office_log (official_id, actor_id, action, ref_id) values (oid, real_uid(), 'team:invite', target::text);
  return target;
end $$;

-- The invitee answers, signed in to their own account.
create or replace function answer_office_invite(oid uuid, accept boolean) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null or acting_by() is not null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from office_members where official_id = oid and profile_id = me and accepted_at is null) then
    raise exception 'no_invite';
  end if;
  if accept then
    update office_members set accepted_at = now() where official_id = oid and profile_id = me;
    insert into office_log (official_id, actor_id, action) values (oid, me, 'team:join');
  else
    delete from office_members where official_id = oid and profile_id = me;
    insert into office_log (official_id, actor_id, action) values (oid, me, 'team:decline');
  end if;
end $$;

create or replace function set_office_member_role(oid uuid, member uuid, member_role text) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if not office_manager(oid) then raise exception 'forbidden' using errcode = '42501'; end if;
  if member_role not in ('admin', 'contributeur') then raise exception 'invalid_role'; end if;
  update office_members set role = member_role where official_id = oid and profile_id = member;
  if not found then raise exception 'not_member'; end if;
  insert into office_log (official_id, actor_id, action, ref_id) values (oid, real_uid(), 'team:role:' || member_role, member::text);
end $$;

-- Removes a member (managers), or leaves the team (the member themself).
create or replace function remove_office_member(oid uuid, member uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if not (office_manager(oid) or member = real_uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from office_members where official_id = oid and profile_id = member;
  if not found then raise exception 'not_member'; end if;
  insert into office_log (official_id, actor_id, action, ref_id)
  values (oid, real_uid(), case when member = real_uid() then 'team:leave' else 'team:remove' end, member::text);
end $$;

-- The offices this member works for (their own login's offices excluded), and pending invitations.
create or replace function my_offices()
returns table (official_id uuid, title text, mandate mandate_type, commune_id smallint, office_id uuid, handle text, display_name text,
               avatar_url text, verified boolean, role text, accepted boolean, invited_at timestamptz)
language sql stable security definer set search_path = politique, extensions, public as $$
  select o.id, o.title, o.mandate, o.commune_id, p.id, p.handle, p.display_name, p.avatar_url, p.verified,
         coalesce(m.role, 'titulaire'), m.accepted_at is not null or m.profile_id is null, coalesce(m.invited_at, o.claimed_at)
    from officials o
    join profiles p on p.id = o.profile_id and p.deleted_at is null
    left join office_members m on m.official_id = o.id and m.profile_id = real_uid()
   where real_uid() is not null
     and (m.profile_id is not null or (o.personal_profile_id = real_uid() and not o.vacant))
     and o.profile_id <> real_uid()
   order by 11, o.title
$$;

-- An office's team, with names, for its managers and members.
create or replace function office_team(oid uuid)
returns table (profile_id uuid, handle text, display_name text, avatar_url text, role text, accepted_at timestamptz,
               invited_at timestamptz, last_acted_at timestamptz, invited_by_name text)
language sql stable security definer set search_path = politique, extensions, public as $$
  select p.id, p.handle, p.display_name, p.avatar_url, 'titulaire', o.claimed_at, o.claimed_at, null::timestamptz, null::text
    from officials o join profiles p on p.id = o.personal_profile_id
   where o.id = oid and office_insider(oid)
  union all
  select p.id, p.handle, p.display_name, p.avatar_url, m.role, m.accepted_at, m.invited_at, m.last_acted_at, i.display_name
    from office_members m join profiles p on p.id = m.profile_id left join profiles i on i.id = m.invited_by
   where m.official_id = oid and office_insider(oid)
$$;

-- The office's recent log, with who did it.
create or replace function office_activity(oid uuid, lim integer default 60)
returns table (id bigint, action text, ref_id text, created_at timestamptz, actor_id uuid, actor_name text, actor_handle text, actor_avatar text)
language sql stable security definer set search_path = politique, extensions, public as $$
  select l.id, l.action, l.ref_id, l.created_at, p.id, p.display_name, p.handle, p.avatar_url
    from office_log l left join profiles p on p.id = l.actor_id
   where l.official_id = oid and office_insider(oid)
   order by l.created_at desc
   limit least(greatest(lim, 1), 200)
$$;

revoke execute on function invite_office_member(uuid, text, text), answer_office_invite(uuid, boolean),
  set_office_member_role(uuid, uuid, text), remove_office_member(uuid, uuid), my_offices(), office_team(uuid),
  office_activity(uuid, integer) from public, anon;
grant execute on function invite_office_member(uuid, text, text), answer_office_invite(uuid, boolean),
  set_office_member_role(uuid, uuid, text), remove_office_member(uuid, uuid), my_offices(), office_team(uuid),
  office_activity(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Handover to the next holder
-- ---------------------------------------------------------------------------
create or replace function handover_office(oid uuid, new_holder text, new_term_start date default current_date) returns uuid
language plpgsql security definer set search_path = politique, extensions, public as $$
declare o officials%rowtype; term uuid; n integer; first_post timestamptz;
begin
  if acting_by() is not null or not is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if char_length(trim(coalesce(new_holder, ''))) < 3 then raise exception 'invalid_name'; end if;
  select * into o from officials where id = oid for update;
  if not found then raise exception 'not_found'; end if;

  if o.profile_id is not null then
    select min(created_at) into first_post from posts where author_id = o.profile_id and office_term_id is null;
    insert into office_terms (official_id, profile_id, holder_name, started_at, created_by)
    values (oid, o.profile_id, o.full_name, coalesce(o.term_start::timestamptz, least(o.claimed_at, first_post), first_post), auth.uid())
    returning id into term;
    update posts set office_term_id = term, is_pinned = false
     where author_id = o.profile_id and office_term_id is null and created_at < now();
    get diagnostics n = row_count;
    update office_terms set posts_count = n where id = term;

    -- Every device signed in to the office is signed out, and the ways in the previous holder
    -- added (Google, Apple, a phone number) are removed. The new holder's e-mail is set by the server (service role).
    begin
      delete from auth.sessions where user_id = o.profile_id;
      delete from auth.identities where user_id = o.profile_id and provider <> 'email';
      update auth.users set phone = null, phone_confirmed_at = null where id = o.profile_id;
    exception when others then
      raise warning 'handover: could not sign the office out: %', sqlerrm;
    end;
  end if;

  delete from office_members where official_id = oid;
  update officials set full_name = trim(new_holder), personal_profile_id = null, vacant = false,
         term_start = new_term_start, term_end = null, updated_at = now()
   where id = oid;
  insert into office_log (official_id, actor_id, action, ref_id) values (oid, auth.uid(), 'handover', term::text);
  return term;
end $$;
revoke execute on function handover_office(uuid, text, date) from public, anon;
grant execute on function handover_office(uuid, text, date) to authenticated;

-- A term's archived posts, newest first (public, like an archived X account).
create or replace function office_term_posts(term uuid, before timestamptz default null, lim integer default 30)
returns setof posts
language sql stable set search_path = politique, extensions, public as $$
  select * from posts
   where office_term_id = term and deleted_at is null and not is_hidden and kind <> 'reply'
     and (before is null or created_at < before)
   order by created_at desc
   limit least(greatest(lim, 1), 60)
$$;
grant execute on function office_term_posts(uuid, timestamptz, integer) to anon, authenticated;
