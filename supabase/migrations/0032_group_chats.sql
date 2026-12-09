-- POLITIQUE: group chats at the level people know from WhatsApp (Ulrich, 9 December 2026).
--
-- What it adds:
--   1. Group info: a description and a photo next to the name, and three settings an admin
--      chooses ("who can change the group's info", "who can send messages", "who can add
--      members": everyone, or admins only).
--   2. Admins. The person who creates a group is its first admin; admins name other admins,
--      dismiss them, and remove members. A group is never left without one: when the last admin
--      goes, the member who has been there longest becomes admin.
--   3. Adding members to an existing group, removing them, and leaving, each through one function
--      that checks who may do it.
--   4. Lines in the conversation that say what happened ("Awa added Yao", "Yao left", "Awa changed
--      the group name"): messages of kind 'system', written only by these functions.
--   5. Mentions: a message lists the members it @mentions, and a mentioned member is notified even
--      when they muted the group, as on WhatsApp.
--   6. Muting for a while (8 hours, a week) as well as for good: conversation_members.muted_until.
--   7. A conversation emptied by an account deletion goes away. Deleting an account removes what
--      it wrote and its place in its conversations; a one-to-one conversation left with nobody
--      to talk to and nothing in it used to stay in the other person's list, as "New group" with
--      a "?" picture (Ulrich's list, 8 December). Same when everyone has left a group.
--
-- Nothing here changes how existing one-to-one conversations work. Apply before deploying the
-- code that goes with it: the app reads the new columns.

set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table politique.conversations
  add column if not exists description text check (description is null or char_length(description) <= 500),
  -- <conversation_id>/<uploader_id>/<file> in the private bucket politique-dm: members only.
  add column if not exists photo_path text,
  add column if not exists info_admins_only boolean not null default false,
  add column if not exists send_admins_only boolean not null default false,
  add column if not exists add_admins_only boolean not null default false;

alter table politique.conversation_members
  add column if not exists role text not null default 'member' check (role in ('member', 'admin')),
  add column if not exists added_by uuid references politique.profiles (id) on delete set null,
  add column if not exists muted_until timestamptz;

alter table politique.messages
  add column if not exists kind text not null default 'text' check (kind in ('text', 'system')),
  -- What a system line says: {"e": event, "u": [member ids], "n": [their names then], "v": value}.
  add column if not exists meta jsonb,
  add column if not exists mentions uuid[] check (mentions is null or cardinality(mentions) <= 50);

-- Existing groups: their creator (or, without one, their oldest member) is admin.
update politique.conversation_members cm set role = 'admin'
  from politique.conversations c
 where c.id = cm.conversation_id and c.is_group and c.created_by = cm.user_id;
update politique.conversation_members cm set role = 'admin'
 where cm.conversation_id in (
         select c.id from politique.conversations c
          where c.is_group
            and not exists (select 1 from politique.conversation_members a where a.conversation_id = c.id and a.role = 'admin'))
   and cm.user_id = (select o.user_id from politique.conversation_members o where o.conversation_id = cm.conversation_id order by o.joined_at, o.user_id limit 1);

-- A member's own mute timer is theirs to set, like muted itself (0012 / 0019).
grant update (muted_until) on politique.conversation_members to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Who may do what
-- ---------------------------------------------------------------------------
create or replace function politique.is_group_admin(cid uuid, who uuid default null) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select exists (select 1 from conversation_members m
                  where m.conversation_id = cid and m.user_id = coalesce(who, auth.uid()) and m.role = 'admin')
$$;

-- Sending in a group whose admins keep the floor to themselves.
create or replace function politique.group_can_send(cid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select not exists (select 1 from conversations c where c.id = cid and c.is_group and c.send_admins_only)
      or is_group_admin(cid)
$$;

revoke execute on function politique.is_group_admin(uuid, uuid), politique.group_can_send(uuid) from public, anon;
grant execute on function politique.is_group_admin(uuid, uuid), politique.group_can_send(uuid) to authenticated, service_role;

-- People write text messages; system lines only come from the functions below.
drop policy if exists messages_people_write_text on politique.messages;
create policy messages_people_write_text on politique.messages as restrictive for insert to authenticated
  with check (kind = 'text' and meta is null);

drop policy if exists messages_group_can_send on politique.messages;
create policy messages_group_can_send on politique.messages as restrictive for insert to authenticated
  with check (politique.group_can_send(conversation_id));

-- ---------------------------------------------------------------------------
-- 3. System lines
-- ---------------------------------------------------------------------------
create or replace function politique.group_event(cid uuid, actor uuid, ev text, extra jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  insert into messages (conversation_id, sender_id, kind, meta)
  values (cid, actor, 'system', jsonb_build_object('e', ev) || coalesce(extra, '{}'::jsonb));
end $$;
revoke execute on function politique.group_event(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function politique.group_event(uuid, uuid, text, jsonb) to service_role;

-- Names as they were, so a line about someone who has since left still reads right.
create or replace function politique.names_of(ids uuid[]) returns jsonb
language sql stable security definer set search_path = politique, extensions, public as $$
  select coalesce(jsonb_agg(p.display_name order by x.ord), '[]'::jsonb)
    from unnest(ids) with ordinality x(id, ord) join profiles p on p.id = x.id
$$;
revoke execute on function politique.names_of(uuid[]) from public, anon, authenticated;
grant execute on function politique.names_of(uuid[]) to service_role;

create or replace function politique.group_guard(cid uuid) returns uuid
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null or is_suspended(me) or not feature_allowed('messages') then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from conversations where id = cid and is_group) then raise exception 'invalid' using errcode = 'P0001'; end if;
  if not exists (select 1 from conversation_members where conversation_id = cid and user_id = me) then raise exception 'forbidden' using errcode = '42501'; end if;
  return me;
end $$;
revoke execute on function politique.group_guard(uuid) from public, anon, authenticated;
grant execute on function politique.group_guard(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Creating, adding, removing, admins, leaving
-- ---------------------------------------------------------------------------
-- As in 0007, and now: the creator is admin, and the conversation opens on "Awa created the group".
create or replace function politique.create_group(group_title text, member_ids uuid[]) returns uuid
language plpgsql security definer set search_path = politique, extensions, public as $$
declare cid uuid; me uuid := auth.uid(); ids uuid[]; t text := nullif(btrim(left(coalesce(group_title, ''), 60)), '');
begin
  if me is null or is_suspended(me) or not feature_allowed('messages') then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(array_agg(distinct x), '{}') into ids from unnest(member_ids) x where x <> me;
  if coalesce(array_length(ids, 1), 0) < 2 or array_length(ids, 1) > 49 then raise exception 'invalid' using errcode = 'P0001'; end if;
  if (select count(*) from profiles where id = any (ids) and deleted_at is null) <> array_length(ids, 1) then raise exception 'invalid' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(ids) x where is_blocked_between(me, x)) then raise exception 'blocked' using errcode = 'P0001'; end if;
  insert into conversations (is_group, title, created_by) values (true, t, me) returning id into cid;
  insert into conversation_members (conversation_id, user_id, role) values (cid, me, 'admin');
  insert into conversation_members (conversation_id, user_id, added_by) select cid, x, me from unnest(ids) x;
  perform group_event(cid, me, 'created', jsonb_build_object('v', t));
  return cid;
end $$;

create or replace function politique.add_group_members(cid uuid, member_ids uuid[]) returns int
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid); ids uuid[]; n int;
begin
  if (select add_admins_only from conversations where id = cid) and not is_group_admin(cid) then
    raise exception 'admins_only' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct x), '{}') into ids
    from unnest(member_ids) x
   where not exists (select 1 from conversation_members m where m.conversation_id = cid and m.user_id = x);
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then return 0; end if;
  if (select count(*) from conversation_members where conversation_id = cid) + n > 50 then raise exception 'group_full' using errcode = 'P0001'; end if;
  if (select count(*) from profiles where id = any (ids) and deleted_at is null) <> n then raise exception 'invalid' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(ids) x where is_blocked_between(me, x)) then raise exception 'blocked' using errcode = 'P0001'; end if;
  insert into conversation_members (conversation_id, user_id, added_by) select cid, x, me from unnest(ids) x;
  perform group_event(cid, me, 'added', jsonb_build_object('u', to_jsonb(ids), 'n', names_of(ids)));
  return n;
end $$;

create or replace function politique.remove_group_member(cid uuid, who uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid);
begin
  if who = me then raise exception 'invalid' using errcode = 'P0001'; end if;
  if not is_group_admin(cid) then raise exception 'admins_only' using errcode = 'P0001'; end if;
  if not exists (select 1 from conversation_members where conversation_id = cid and user_id = who) then return; end if;
  -- The person who made the group can leave it, but nobody can put them out of it.
  if (select created_by from conversations where id = cid) = who then raise exception 'creator' using errcode = 'P0001'; end if;
  perform group_event(cid, me, 'removed', jsonb_build_object('u', jsonb_build_array(who), 'n', names_of(array[who])));
  delete from conversation_members where conversation_id = cid and user_id = who;
end $$;

create or replace function politique.set_group_admin(cid uuid, who uuid, make boolean) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid);
begin
  if not is_group_admin(cid) then raise exception 'admins_only' using errcode = 'P0001'; end if;
  if not make and (select created_by from conversations where id = cid) = who and who <> me then raise exception 'creator' using errcode = 'P0001'; end if;
  update conversation_members set role = case when make then 'admin' else 'member' end
   where conversation_id = cid and user_id = who and role <> case when make then 'admin' else 'member' end;
  if not found then return; end if;
  -- Stepping down as the only admin hands the group to the member who has been there longest.
  if not exists (select 1 from conversation_members where conversation_id = cid and role = 'admin') then
    update conversation_members set role = 'admin'
     where conversation_id = cid
       and user_id = (select user_id from conversation_members where conversation_id = cid and user_id <> who order by joined_at, user_id limit 1);
  end if;
  perform group_event(cid, me, case when make then 'admin' else 'unadmin' end, jsonb_build_object('u', jsonb_build_array(who), 'n', names_of(array[who])));
end $$;

-- Name, description or photo. An empty value clears the description or the photo; a group keeps a
-- name only if it has one (without, its members' names stand in).
create or replace function politique.update_group_info(cid uuid, field text, value text) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid); c conversations%rowtype; v text := nullif(btrim(coalesce(value, '')), '');
begin
  select * into c from conversations where id = cid for update;
  if c.info_admins_only and not is_group_admin(cid) then raise exception 'admins_only' using errcode = 'P0001'; end if;
  if field = 'title' then
    v := left(v, 60);
    if v is not distinct from c.title then return; end if;
    update conversations set title = v where id = cid;
    perform group_event(cid, me, 'title', jsonb_build_object('v', v));
  elsif field = 'description' then
    if v is not null and char_length(v) > 500 then raise exception 'invalid' using errcode = 'P0001'; end if;
    if v is not distinct from c.description then return; end if;
    update conversations set description = v where id = cid;
    perform group_event(cid, me, 'description', jsonb_build_object('v', v));
  elsif field = 'photo' then
    if v is not null and v !~ ('^' || cid::text || '/' || me::text || '/[A-Za-z0-9._-]{1,120}$') then raise exception 'invalid' using errcode = 'P0001'; end if;
    if v is not distinct from c.photo_path then return; end if;
    update conversations set photo_path = v where id = cid;
    perform group_event(cid, me, case when v is null then 'photo_removed' else 'photo' end, '{}'::jsonb);
  else
    raise exception 'invalid' using errcode = 'P0001';
  end if;
end $$;

create or replace function politique.set_group_settings(cid uuid, info_admins boolean, send_admins boolean, add_admins boolean) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid); c conversations%rowtype;
begin
  if not is_group_admin(cid) then raise exception 'admins_only' using errcode = 'P0001'; end if;
  select * into c from conversations where id = cid for update;
  update conversations
     set info_admins_only = coalesce(info_admins, info_admins_only),
         send_admins_only = coalesce(send_admins, send_admins_only),
         add_admins_only = coalesce(add_admins, add_admins_only)
   where id = cid;
  -- Only the change everyone feels gets a line: who can send messages.
  if send_admins is not null and send_admins <> c.send_admins_only then
    perform group_event(cid, me, case when send_admins then 'send_admins' else 'send_all' end, '{}'::jsonb);
  end if;
  if info_admins is not null and info_admins <> c.info_admins_only then
    perform group_event(cid, me, case when info_admins then 'info_admins' else 'info_all' end, '{}'::jsonb);
  end if;
end $$;

-- As in 0007, and now it says so in the group. The group's admin, the clean-up of an empty group
-- and the photo of a group left empty are handled by trg_member_gone below.
create or replace function politique.leave_conversation(cid uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from conversations where id = cid and is_group) then raise exception 'invalid' using errcode = 'P0001'; end if;
  if not exists (select 1 from conversation_members where conversation_id = cid and user_id = me) then return; end if;
  if (select count(*) from conversation_members where conversation_id = cid) > 1 then
    perform group_event(cid, me, 'left', jsonb_build_object('n', names_of(array[me])));
  end if;
  delete from conversation_members where conversation_id = cid and user_id = me;
end $$;

revoke execute on function
  politique.add_group_members(uuid, uuid[]), politique.remove_group_member(uuid, uuid), politique.set_group_admin(uuid, uuid, boolean),
  politique.update_group_info(uuid, text, text), politique.set_group_settings(uuid, boolean, boolean, boolean)
  from public, anon;
grant execute on function
  politique.add_group_members(uuid, uuid[]), politique.remove_group_member(uuid, uuid), politique.set_group_admin(uuid, uuid, boolean),
  politique.update_group_info(uuid, text, text), politique.set_group_settings(uuid, boolean, boolean, boolean),
  politique.create_group(text, uuid[]), politique.leave_conversation(uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. A member gone: someone in charge, or no empty conversation left behind
-- ---------------------------------------------------------------------------
-- Deferred to the end of the transaction, so an account deletion has removed everything it
-- removes (its messages too) before this looks at what is left.
create or replace function politique.trg_member_gone() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare c conversations%rowtype;
begin
  select * into c from conversations where id = old.conversation_id;
  if not found then return null; end if;
  if not exists (select 1 from conversation_members where conversation_id = c.id) then
    delete from conversations where id = c.id;
    return null;
  end if;
  if not c.is_group then
    -- Nothing left to read with nobody left to read it with: the conversation goes.
    if not exists (select 1 from messages where conversation_id = c.id and deleted_at is null) then
      delete from conversations where id = c.id;
    else
      -- What is left is dated by its newest message, so the list and its unread badge follow.
      update conversations set last_message_at = (select max(created_at) from messages where conversation_id = c.id and deleted_at is null)
       where id = c.id;
    end if;
    return null;
  end if;
  if not exists (select 1 from conversation_members where conversation_id = c.id and role = 'admin') then
    update conversation_members set role = 'admin'
     where conversation_id = c.id
       and user_id = (select user_id from conversation_members where conversation_id = c.id order by joined_at, user_id limit 1);
  end if;
  return null;
end $$;

drop trigger if exists member_gone on politique.conversation_members;
create constraint trigger member_gone after delete on politique.conversation_members
  deferrable initially deferred for each row execute function politique.trg_member_gone();

-- The conversations already emptied that way (two on 9 December, one of them in Ulrich's list).
delete from politique.conversations c
 where not exists (select 1 from politique.conversation_members m where m.conversation_id = c.id);
delete from politique.conversations c
 where not c.is_group
   and (select count(*) from politique.conversation_members m where m.conversation_id = c.id) < 2
   and not exists (select 1 from politique.messages x where x.conversation_id = c.id and x.deleted_at is null);

-- ---------------------------------------------------------------------------
-- 6. Notifications: system lines, mentions, timed mute
-- ---------------------------------------------------------------------------
-- As in 0026, and now:
--   * a system line moves the conversation up the list but notifies nobody, except the people it
--     says were added, or everyone else when the group is created (they learn they are in it);
--   * a muted member is still notified when a message @mentions them;
--   * a mute with an end (muted_until) stops counting once that time has passed.
create or replace function politique.trg_messages() returns trigger language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  update conversations set last_message_at = new.created_at where id = new.conversation_id;
  update conversation_members cm
     set last_read_at = new.created_at,
         delivered_at = greatest(cm.delivered_at, new.created_at),
         read_receipt_at = case
           when coalesce((select p.read_receipts from profiles p where p.id = new.sender_id), true)
           then new.created_at else cm.read_receipt_at end
   where cm.conversation_id = new.conversation_id and cm.user_id = new.sender_id;
  if new.kind = 'system' then
    if new.meta ->> 'e' in ('created', 'added') then
      insert into notifications (user_id, actor_id, type, ref_id)
      select cm.user_id, new.sender_id, 'message'::notification_type, new.conversation_id
        from conversation_members cm
       where cm.conversation_id = new.conversation_id and cm.user_id <> new.sender_id
         and (new.meta ->> 'e' = 'created'
              or cm.user_id::text in (select jsonb_array_elements_text(coalesce(new.meta -> 'u', '[]'::jsonb))));
    end if;
    return new;
  end if;
  insert into notifications (user_id, actor_id, type, ref_id)
  select cm.user_id, new.sender_id, 'message'::notification_type, new.conversation_id
  from conversation_members cm
  where cm.conversation_id = new.conversation_id and cm.user_id <> new.sender_id
    and (not cm.muted
         or (cm.muted_until is not null and cm.muted_until <= now())
         or cm.user_id = any (coalesce(new.mentions, '{}'::uuid[])));
  return new;
end $$;
