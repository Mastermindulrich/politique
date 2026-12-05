-- 0021: who can reply, hidden replies and follow packs. After Bluesky's thread gates and
-- starter packs (github.com/bluesky-social/social-app, MIT), rebuilt for POLITIQUE.
--
--   * posts.reply_policy: on a post that starts a conversation, who may answer it:
--     everyone (default), people the author follows, people the author mentions, or nobody.
--     The author can change it later. The author of the conversation can always answer.
--   * posts.hidden_by_author: the person who started a conversation can tuck a reply away. It is
--     not deleted: it stays readable behind "Réponses masquées".
--   * Follow packs: ready-made lists to follow in one tap. Some are built from our own data
--     (my elected officials, the government, the National Assembly…); members can make their own.
--
-- Needs 0020. Safe to run twice.

set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- Who can reply
-- ---------------------------------------------------------------------------
alter table posts add column if not exists reply_policy text not null default 'everyone';
alter table posts add column if not exists hidden_by_author boolean not null default false;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'posts_reply_policy_check') then
    alter table posts add constraint posts_reply_policy_check check (reply_policy in ('everyone', 'following', 'mentioned', 'nobody'));
  end if;
end $$;

-- Whether `uid` may reply to the conversation that `parent` belongs to.
create or replace function can_reply(parent uuid, uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select case
    when uid is null then false
    else coalesce((
      select r.author_id = uid
          or r.reply_policy = 'everyone'
          or (r.reply_policy = 'following' and exists (select 1 from follows f where f.follower_id = r.author_id and f.followee_id = uid))
          or (r.reply_policy = 'mentioned' and uid = any (r.mentions))
      from posts p join posts r on r.id = coalesce(p.root_id, p.id)
      where p.id = parent), false)
  end
$$;

create or replace function trg_reply_gate() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.parent_id is not null then
    -- A reply never sets rules of its own: the conversation's first post does.
    new.reply_policy := 'everyone';
    if is_untrusted() and not can_reply(new.parent_id, new.author_id) then
      raise exception 'replies_restricted' using errcode = 'P0001';
    end if;
  end if;
  if is_untrusted() then new.hidden_by_author := false; end if;
  return new;
end $$;
drop trigger if exists b_reply_gate on posts;
create trigger b_reply_gate before insert on posts for each row execute function trg_reply_gate();

-- The author changes who can reply, later.
create or replace function set_reply_policy(pid uuid, policy text) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if policy not in ('everyone', 'following', 'mentioned', 'nobody') then raise exception 'invalid' using errcode = 'P0001'; end if;
  update posts set reply_policy = policy
  where id = pid and author_id = auth.uid() and parent_id is null and deleted_at is null;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;

-- The person who started the conversation hides or shows a reply in it.
create or replace function hide_reply(rid uuid, hide boolean) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  update posts p set hidden_by_author = hide
  from posts r
  where p.id = rid and p.parent_id is not null and r.id = p.root_id and r.author_id = auth.uid() and p.author_id <> auth.uid();
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- Follow packs
-- ---------------------------------------------------------------------------
create table if not exists follow_packs (
  id          uuid primary key default gen_random_uuid(),
  created_by  uuid not null references profiles(id) on delete cascade,
  title       text not null check (char_length(btrim(title)) between 3 and 60),
  description text check (char_length(description) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists follow_packs_creator on follow_packs(created_by, created_at desc);

create table if not exists follow_pack_members (
  pack_id    uuid not null references follow_packs(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  position   smallint not null default 0,
  primary key (pack_id, profile_id)
);
create index if not exists follow_pack_members_profile on follow_pack_members(profile_id);

alter table follow_packs enable row level security;
alter table follow_pack_members enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'politique' and policyname = 'follow_packs_read') then
    create policy follow_packs_read on follow_packs for select using (true);
    create policy follow_packs_own on follow_packs for insert with check (created_by = auth.uid() and not is_suspended(auth.uid()));
    create policy follow_packs_edit on follow_packs for update using (created_by = auth.uid() or is_moderator());
    create policy follow_packs_del on follow_packs for delete using (created_by = auth.uid() or is_moderator());
    create policy follow_pack_members_read on follow_pack_members for select using (true);
    create policy follow_pack_members_own on follow_pack_members for all
      using (exists (select 1 from follow_packs k where k.id = pack_id and k.created_by = auth.uid()))
      with check (exists (select 1 from follow_packs k where k.id = pack_id and k.created_by = auth.uid()));
  end if;
end $$;
grant select on follow_packs, follow_pack_members to anon, authenticated;
grant insert, update, delete on follow_packs, follow_pack_members to authenticated;
grant all on follow_packs, follow_pack_members to service_role;

-- A pack holds 2 to 150 people; a member makes at most 20 packs.
create or replace function trg_follow_pack_limits() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if tg_table_name = 'follow_packs' then
    if is_untrusted() then new.created_at := now(); end if;
    new.updated_at := now();
    if tg_op = 'INSERT' and (select count(*) from follow_packs where created_by = new.created_by) >= 20 then
      raise exception 'pack_limit' using errcode = 'P0001';
    end if;
  else
    if (select count(*) from follow_pack_members where pack_id = new.pack_id) >= 150 then
      raise exception 'pack_full' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists follow_packs_limits on follow_packs;
create trigger follow_packs_limits before insert or update on follow_packs for each row execute function trg_follow_pack_limits();
drop trigger if exists follow_pack_members_limits on follow_pack_members;
create trigger follow_pack_members_limits before insert on follow_pack_members for each row execute function trg_follow_pack_limits();

-- The people in a pack: a member's pack by id, or one of the built-in packs by key.
--   mes-elus       the officials of the caller's voting place (from the private voting place)
--   gouvernement   the President, Vice-President, Prime Minister and ministers
--   assemblee      the National Assembly
--   senat          the Senate
--   maires-abidjan the mayors of the District of Abidjan
--   regions        the presidents of regional councils
--   medias         verified media
-- Only people who have an account on POLITIQUE are listed.
create or replace function follow_pack_people(pack text) returns setof profiles
language sql stable security definer set search_path = politique, extensions, public as $$
  with ids as (
    select m.profile_id as id, m.position as ord from follow_pack_members m
      where pack ~ '^[0-9a-f-]{36}$' and m.pack_id = pack::uuid
    union all
    select o.profile_id, row_number() over ()::int from my_officials() o where pack = 'mes-elus' and o.profile_id is not null
    union all
    select o.profile_id, o.rank from officials o
      where o.profile_id is not null and not o.vacant and (
        (pack = 'gouvernement' and (o.institution = 'gouvernement' or o.mandate in ('president', 'vice_president', 'premier_ministre')))
        or (pack = 'assemblee' and o.institution = 'assemblee')
        or (pack = 'senat' and o.institution = 'senat')
        or (pack = 'maires-abidjan' and o.mandate = 'maire' and o.region_id = 1)
        or (pack = 'regions' and o.mandate = 'president_conseil_regional'))
    union all
    select p.id, 0 from profiles p where pack = 'medias' and p.account_type = 'media' and p.verified
  )
  select p.* from profiles p join (select id, min(ord) ord from ids group by id) i on i.id = p.id
  where p.deleted_at is null and p.id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid)
    and not is_blocked_between(auth.uid(), p.id)
  order by i.ord, p.followers_count desc, p.display_name
  limit 300
$$;

-- Follow everyone in a pack in one tap. The usual per-minute follow limit is lifted for this one
-- call only; packs themselves are limited to 10 a day per member.
create or replace function follow_pack(pack text) returns integer
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid(); n int := 0; pid uuid;
begin
  if me is null or is_suspended(me) then raise exception 'forbidden' using errcode = '42501'; end if;
  if (select count(*) from pack_follow_log where user_id = me and created_at > now() - interval '1 day') >= 10 then
    raise exception 'rate_limit' using errcode = 'P0001', hint = 'follow_packs';
  end if;
  insert into pack_follow_log (user_id, pack) values (me, left(pack, 60));
  perform set_config('politique.bulk_follow', 'on', true);
  for pid in select id from follow_pack_people(pack) loop
    begin
      insert into follows (follower_id, followee_id) values (me, pid) on conflict do nothing;
      if found then n := n + 1; end if;
    exception when others then null; -- blocked either way, or gone: skip that one
    end;
  end loop;
  perform set_config('politique.bulk_follow', 'off', true);
  return n;
end $$;

create table if not exists pack_follow_log (
  user_id    uuid not null references profiles(id) on delete cascade,
  pack       text not null,
  created_at timestamptz not null default now()
);
create index if not exists pack_follow_log_user on pack_follow_log(user_id, created_at desc);
alter table pack_follow_log enable row level security;
grant all on pack_follow_log to service_role;

-- The follow rate limit lets a follow pack through; the setting can only be turned on inside
-- follow_pack() (members cannot run set_config through the API).
create or replace function trg_rate_limit() returns trigger language plpgsql security definer set search_path = politique, extensions, public as $$
declare uid uuid := auth.uid(); n int; i int := 1;
begin
  if uid is null or request_role() = 'service_role' then return new; end if;
  if tg_table_name = 'follows' and current_setting('politique.bulk_follow', true) = 'on' then return new; end if;
  while i + 1 < tg_nargs loop
    execute format('select count(*) from %I.%I where %I = $1 and created_at > now() - $2::interval', tg_table_schema, tg_table_name, tg_argv[0])
      into n using uid, tg_argv[i + 1];
    if n >= tg_argv[i]::int then
      raise exception 'rate_limit' using errcode = 'P0001', hint = tg_table_name;
    end if;
    i := i + 2;
  end loop;
  return new;
end $$;

grant execute on function can_reply(uuid, uuid), set_reply_policy(uuid, text), hide_reply(uuid, boolean), follow_pack(text) to authenticated, service_role;
grant execute on function follow_pack_people(text) to anon, authenticated, service_role;
