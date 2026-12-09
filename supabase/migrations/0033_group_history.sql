-- POLITIQUE: what a group member can read, from the moment they join until they leave
-- (Ulrich, 9 December 2026: "people should always have a read only access of the moment they
-- enter a group until the instant they are no longer part of the group, just like on WhatsApp").
--
-- Until now, leaving a group or being removed from it deleted the member's row, and the whole
-- conversation vanished from their list. Now:
--   * someone added to a group reads what is written from the moment they are added, not before;
--   * someone who leaves or is removed keeps the conversation, read only, up to the moment they
--     left: they read it, search it, open its photos and files, but they do not write, react,
--     receive new messages or get notified, and they no longer count as a member anywhere;
--   * they can delete it from their list for good ("Supprimer le groupe"), as on WhatsApp;
--   * added back later, they read again from the moment they are back.
--
-- One-to-one conversations are untouched. Apply after 0032 and before deploying the code that goes
-- with it: the app reads conversation_members.left_at.

set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- 1. When a member stopped being one
-- ---------------------------------------------------------------------------
alter table politique.conversation_members
  add column if not exists left_at timestamptz;

create index if not exists conversation_members_active_idx
  on politique.conversation_members (conversation_id) where left_at is null;

-- ---------------------------------------------------------------------------
-- 2. Who is a member, who was one, and what each can read
-- ---------------------------------------------------------------------------
-- A member today: everything that writes (sending, reacting, editing, uploading, calling) asks this.
create or replace function politique.is_conversation_member(cid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select exists (select 1 from conversation_members m
                  where m.conversation_id = cid and m.user_id = auth.uid() and m.left_at is null)
$$;

-- A member today or earlier: the conversation stays in their list.
create or replace function politique.was_conversation_member(cid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select exists (select 1 from conversation_members m where m.conversation_id = cid and m.user_id = auth.uid())
$$;

-- A message written at `at` is readable by a group member who was there at that moment. In a
-- one-to-one conversation both people read everything, as before.
create or replace function politique.message_visible(cid uuid, at timestamptz) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select exists (
    select 1 from conversation_members m join conversations c on c.id = m.conversation_id
     where m.conversation_id = cid and m.user_id = auth.uid()
       and (not c.is_group or (at >= m.joined_at and (m.left_at is null or at <= m.left_at))))
$$;

revoke execute on function politique.was_conversation_member(uuid), politique.message_visible(uuid, timestamptz) from public, anon;
grant execute on function politique.was_conversation_member(uuid), politique.message_visible(uuid, timestamptz) to authenticated, service_role;

drop policy if exists messages_read on politique.messages;
create policy messages_read on politique.messages for select
  using (politique.message_visible(conversation_id, created_at));

-- (Conversations are only created through functions since 0012, so "or I created it" is gone: a
-- creator who deleted a group from their list no longer sees it.)
drop policy if exists conversations_read on politique.conversations;
create policy conversations_read on politique.conversations for select
  using (politique.was_conversation_member(id));

drop policy if exists members_read on politique.conversation_members;
create policy members_read on politique.conversation_members for select
  using (user_id = auth.uid() or politique.was_conversation_member(conversation_id));

drop policy if exists message_reactions_read on politique.message_reactions;
create policy message_reactions_read on politique.message_reactions for select to authenticated
  using ((select politique.was_conversation_member(conversation_id)));

-- Files: a member reads every file of the conversation and writes their own. A former member
-- reads only the group's photo and the files of the messages they can still read.
create or replace function politique.dm_object_allowed(object_name text, op text) returns boolean
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare parts text[] := string_to_array(object_name, '/'); cid uuid; base text;
begin
  if auth.uid() is null or array_length(parts, 1) <> 3 or parts[3] = '' then return false; end if;
  if parts[1] !~ '^[0-9a-f-]{36}$' then return false; end if;
  cid := parts[1]::uuid;
  if not is_conversation_member(cid) then
    if op <> 'read' or not was_conversation_member(cid) then return false; end if;
    base := regexp_replace(object_name, '\.d\.webp$', '');
    return exists (select 1 from conversations c where c.id = cid and c.photo_path = base)
        or exists (select 1 from messages x
                    where x.conversation_id = cid and x.deleted_at is null
                      and x.media @> jsonb_build_array(jsonb_build_object('path', base))
                      and message_visible(cid, x.created_at));
  end if;
  if op = 'read' then return true; end if;
  return parts[2] = auth.uid()::text
     and not is_suspended(auth.uid())
     and feature_allowed('messages') and feature_allowed('media_uploads');
end $$;

-- As in 0032, with "admin" meaning an admin today.
create or replace function politique.is_group_admin(cid uuid, who uuid default null) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select exists (select 1 from conversation_members m
                  where m.conversation_id = cid and m.user_id = coalesce(who, auth.uid())
                    and m.role = 'admin' and m.left_at is null)
$$;

create or replace function politique.group_guard(cid uuid) returns uuid
language plpgsql stable security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null or is_suspended(me) or not feature_allowed('messages') then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from conversations where id = cid and is_group) then raise exception 'invalid' using errcode = 'P0001'; end if;
  if not exists (select 1 from conversation_members where conversation_id = cid and user_id = me and left_at is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return me;
end $$;

-- A group always has an admin among the people still in it: when there is none, the member who
-- has been there longest becomes one.
create or replace function politique.ensure_group_admin(cid uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if not exists (select 1 from conversation_members where conversation_id = cid and role = 'admin' and left_at is null) then
    update conversation_members set role = 'admin'
     where conversation_id = cid
       and user_id = (select user_id from conversation_members
                       where conversation_id = cid and left_at is null order by joined_at, user_id limit 1);
  end if;
end $$;
revoke execute on function politique.ensure_group_admin(uuid) from public, anon, authenticated;
grant execute on function politique.ensure_group_admin(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Adding, removing, leaving, admins (as in 0032, with members who left kept read only)
-- ---------------------------------------------------------------------------
create or replace function politique.add_group_members(cid uuid, member_ids uuid[]) returns int
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid); ids uuid[]; n int;
begin
  if (select add_admins_only from conversations where id = cid) and not is_group_admin(cid) then
    raise exception 'admins_only' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(distinct x), '{}') into ids
    from unnest(member_ids) x
   where not exists (select 1 from conversation_members m where m.conversation_id = cid and m.user_id = x and m.left_at is null);
  n := coalesce(array_length(ids, 1), 0);
  if n = 0 then return 0; end if;
  if (select count(*) from conversation_members where conversation_id = cid and left_at is null) + n > 50 then
    raise exception 'group_full' using errcode = 'P0001';
  end if;
  if (select count(*) from profiles where id = any (ids) and deleted_at is null) <> n then raise exception 'invalid' using errcode = 'P0001'; end if;
  if exists (select 1 from unnest(ids) x where is_blocked_between(me, x)) then raise exception 'blocked' using errcode = 'P0001'; end if;
  -- Someone who was in the group before comes back reading from now on.
  update conversation_members
     set left_at = null, joined_at = now(), role = 'member', added_by = me, last_read_at = null
   where conversation_id = cid and user_id = any (ids) and left_at is not null;
  insert into conversation_members (conversation_id, user_id, added_by)
  select cid, x, me from unnest(ids) x
   where not exists (select 1 from conversation_members m where m.conversation_id = cid and m.user_id = x);
  perform group_event(cid, me, 'added', jsonb_build_object('u', to_jsonb(ids), 'n', names_of(ids)));
  return n;
end $$;

create or replace function politique.remove_group_member(cid uuid, who uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid);
begin
  if who = me then raise exception 'invalid' using errcode = 'P0001'; end if;
  if not is_group_admin(cid) then raise exception 'admins_only' using errcode = 'P0001'; end if;
  if not exists (select 1 from conversation_members where conversation_id = cid and user_id = who and left_at is null) then return; end if;
  if (select created_by from conversations where id = cid) = who then raise exception 'creator' using errcode = 'P0001'; end if;
  -- The line comes first, so the person removed still reads "Awa removed you".
  perform group_event(cid, me, 'removed', jsonb_build_object('u', jsonb_build_array(who), 'n', names_of(array[who])));
  update conversation_members set left_at = now(), role = 'member' where conversation_id = cid and user_id = who;
end $$;

create or replace function politique.set_group_admin(cid uuid, who uuid, make boolean) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := group_guard(cid);
begin
  if not is_group_admin(cid) then raise exception 'admins_only' using errcode = 'P0001'; end if;
  if not make and (select created_by from conversations where id = cid) = who and who <> me then raise exception 'creator' using errcode = 'P0001'; end if;
  update conversation_members set role = case when make then 'admin' else 'member' end
   where conversation_id = cid and user_id = who and left_at is null and role <> case when make then 'admin' else 'member' end;
  if not found then return; end if;
  if not exists (select 1 from conversation_members where conversation_id = cid and role = 'admin' and left_at is null) then
    update conversation_members set role = 'admin'
     where conversation_id = cid
       and user_id = (select user_id from conversation_members
                       where conversation_id = cid and user_id <> who and left_at is null order by joined_at, user_id limit 1);
  end if;
  perform group_event(cid, me, case when make then 'admin' else 'unadmin' end, jsonb_build_object('u', jsonb_build_array(who), 'n', names_of(array[who])));
end $$;

-- Leaving keeps the conversation in the member's list, read only, up to this moment.
create or replace function politique.leave_conversation(cid uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from conversations where id = cid and is_group) then raise exception 'invalid' using errcode = 'P0001'; end if;
  if not exists (select 1 from conversation_members where conversation_id = cid and user_id = me and left_at is null) then return; end if;
  if exists (select 1 from conversation_members where conversation_id = cid and user_id <> me and left_at is null) then
    perform group_event(cid, me, 'left', jsonb_build_object('n', names_of(array[me])));
  end if;
  update conversation_members set left_at = now(), role = 'member' where conversation_id = cid and user_id = me;
  perform ensure_group_admin(cid);
end $$;

-- Deleting a group one has left: it goes from their list for good (and the group itself goes once
-- nobody is left in it, members or former members).
create or replace function politique.forget_conversation(cid uuid) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if exists (select 1 from conversation_members where conversation_id = cid and user_id = me and left_at is null) then
    raise exception 'invalid' using errcode = 'P0001';
  end if;
  delete from conversation_members where conversation_id = cid and user_id = me;
  delete from message_hides where conversation_id = cid and user_id = me;
end $$;

revoke execute on function politique.forget_conversation(uuid) from public, anon;
grant execute on function politique.forget_conversation(uuid) to authenticated, service_role;

-- As in 0032. The admin handed over is one still in the group.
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
    if not exists (select 1 from messages where conversation_id = c.id and deleted_at is null) then
      delete from conversations where id = c.id;
    else
      update conversations set last_message_at = (select max(created_at) from messages where conversation_id = c.id and deleted_at is null)
       where id = c.id;
    end if;
    return null;
  end if;
  perform ensure_group_admin(c.id);
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Deleting a message for oneself works on what a former member can still read
-- ---------------------------------------------------------------------------
-- As in 0026: "for everyone" stays with members today; "for me" with anyone who reads it.
create or replace function politique.delete_message(mid uuid, for_all boolean default false) returns jsonb
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid(); m messages%rowtype; latest timestamptz;
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into m from messages where id = mid for update;
  if not found or not message_visible(m.conversation_id, m.created_at) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if not coalesce(for_all, false) then
    insert into message_hides (user_id, message_id, conversation_id)
    values (me, mid, m.conversation_id)
    on conflict do nothing;
    return '[]'::jsonb;
  end if;

  if m.sender_id <> me or not is_conversation_member(m.conversation_id) then raise exception 'forbidden' using errcode = '42501'; end if;
  if m.deleted_at is not null then return '[]'::jsonb; end if;
  if exists (select 1 from reports r where r.message_id = mid) then
    insert into message_archive (message_id, conversation_id, sender_id, text, media, reason)
    values (m.id, m.conversation_id, m.sender_id, m.text, m.media, 'delete');
  end if;
  update messages set deleted_at = now(), text = '', media = '[]'::jsonb, edited_at = null where id = mid;
  delete from message_reactions where message_id = mid;

  if (select last_message_at from conversations where id = m.conversation_id) = m.created_at then
    select max(created_at) into latest from messages where conversation_id = m.conversation_id and deleted_at is null;
    update conversations set last_message_at = latest where id = m.conversation_id;
  end if;
  return m.media;
end $$;

-- ---------------------------------------------------------------------------
-- 5. New messages reach members only
-- ---------------------------------------------------------------------------
-- As in 0032, and: former members are not notified, and what is written after they left never
-- shows as unread for them (their read mark follows the conversation).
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
  update conversation_members cm
     set last_read_at = greatest(cm.last_read_at, new.created_at)
   where cm.conversation_id = new.conversation_id and cm.left_at is not null and cm.left_at < new.created_at;
  if new.kind = 'system' then
    if new.meta ->> 'e' in ('created', 'added') then
      insert into notifications (user_id, actor_id, type, ref_id)
      select cm.user_id, new.sender_id, 'message'::notification_type, new.conversation_id
        from conversation_members cm
       where cm.conversation_id = new.conversation_id and cm.user_id <> new.sender_id and cm.left_at is null
         and (new.meta ->> 'e' = 'created'
              or cm.user_id::text in (select jsonb_array_elements_text(coalesce(new.meta -> 'u', '[]'::jsonb))));
    end if;
    return new;
  end if;
  insert into notifications (user_id, actor_id, type, ref_id)
  select cm.user_id, new.sender_id, 'message'::notification_type, new.conversation_id
  from conversation_members cm
  where cm.conversation_id = new.conversation_id and cm.user_id <> new.sender_id and cm.left_at is null
    and (not cm.muted
         or (cm.muted_until is not null and cm.muted_until <= now())
         or cm.user_id = any (coalesce(new.mentions, '{}'::uuid[])));
  return new;
end $$;
