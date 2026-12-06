-- POLITIQUE: editing and deleting messages, "delivered" ticks, and a shorter edit window for
-- posts (Ulrich, 6 December 2026).
--
-- What it adds:
--   1. Editing a message after sending it, for 15 minutes, as on WhatsApp. The bubble then says
--      "modifié". Only the text can change; a message with no text (photo, voice, sticker, GIF)
--      has nothing to edit.
--   2. Deleting a message:
--        * "for everyone", the sender only, at any time: the text and attachments are wiped from
--          the row, so no member can read them again, even through the API;
--        * "for me", any member, on any message: it disappears from that member's screens only
--          (message_hides, and a restrictive read policy on messages).
--   3. A middle tick: conversation_members.delivered_at, how far a member's phone or browser has
--      received the conversation. One tick = stored; two = it reached the other person; two in
--      green = read (read_receipt_at, 0017). Written when the app or site is open, when a message
--      arrives live, when a push reaches the iPhone (notification extension) or a browser (service
--      worker), and when the conversation is read.
--   4. Posts can be edited during the 5 minutes after publishing, instead of an hour.
--
-- Moderation: editing or deleting a message that someone has reported keeps the earlier text in
-- message_archive, which only moderators can read. Messages nobody reported leave no copy.

set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
alter table politique.messages add column if not exists edited_at timestamptz;
alter table politique.conversation_members add column if not exists delivered_at timestamptz;

-- What a member has already read was delivered to them.
update politique.conversation_members
   set delivered_at = greatest(last_read_at, read_receipt_at)
 where delivered_at is null and coalesce(last_read_at, read_receipt_at) is not null;

-- ---------------------------------------------------------------------------
-- 2. Earlier versions of reported messages (moderators only)
-- ---------------------------------------------------------------------------
create table if not exists politique.message_archive (
  id              uuid primary key default gen_random_uuid(),
  message_id      uuid not null references politique.messages (id) on delete cascade,
  conversation_id uuid not null references politique.conversations (id) on delete cascade,
  sender_id       uuid not null references politique.profiles (id) on delete cascade,
  text            text not null,
  media           jsonb not null default '[]'::jsonb,
  reason          text not null check (reason in ('edit', 'delete')),
  created_at      timestamptz not null default now()
);
create index if not exists message_archive_message_idx on politique.message_archive (message_id);
alter table politique.message_archive enable row level security;
drop policy if exists message_archive_mod on politique.message_archive;
create policy message_archive_mod on politique.message_archive for select using (is_moderator());
revoke all on politique.message_archive from public, anon, authenticated;
grant select on politique.message_archive to authenticated;
grant all on politique.message_archive to service_role;

-- ---------------------------------------------------------------------------
-- 3. "Delete for me"
-- ---------------------------------------------------------------------------
create table if not exists politique.message_hides (
  user_id         uuid not null references politique.profiles (id) on delete cascade,
  message_id      uuid not null references politique.messages (id) on delete cascade,
  conversation_id uuid not null references politique.conversations (id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (user_id, message_id)
);
alter table politique.message_hides enable row level security;
drop policy if exists message_hides_own on politique.message_hides;
create policy message_hides_own on politique.message_hides for select using (user_id = auth.uid());
revoke all on politique.message_hides from public, anon, authenticated;
grant select on politique.message_hides to authenticated;
grant all on politique.message_hides to service_role;

-- A message a member deleted for themselves is no longer theirs to read: not in the conversation,
-- not in the list's preview, not live, not in search. Restrictive, so it narrows messages_read.
drop policy if exists messages_not_hidden on politique.messages;
create policy messages_not_hidden on politique.messages as restrictive for select to authenticated
  using (not exists (
    select 1 from politique.message_hides h
     where h.user_id = (select auth.uid()) and h.message_id = messages.id));

-- ---------------------------------------------------------------------------
-- 4. Edit a message
-- ---------------------------------------------------------------------------
create or replace function politique.edit_message(mid uuid, new_text text) returns politique.messages
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid(); m messages%rowtype; body text := btrim(coalesce(new_text, ''));
begin
  if me is null or is_suspended(me) or not feature_allowed('messages') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into m from messages where id = mid for update;
  if not found or m.sender_id <> me or m.deleted_at is not null or not is_conversation_member(m.conversation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if m.created_at < now() - interval '15 minutes' then raise exception 'edit_window' using errcode = 'P0001'; end if;
  if m.text = '' or body = '' or char_length(body) > 4000 then raise exception 'invalid' using errcode = 'P0001'; end if;
  if body = m.text then return m; end if;
  if exists (select 1 from reports r where r.message_id = mid) then
    insert into message_archive (message_id, conversation_id, sender_id, text, media, reason)
    values (m.id, m.conversation_id, m.sender_id, m.text, m.media, 'edit');
  end if;
  update messages set text = body, edited_at = now() where id = mid returning * into m;
  return m;
end $$;
revoke execute on function politique.edit_message(uuid, text) from public, anon;
grant execute on function politique.edit_message(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Delete a message, for everyone (sender) or for me (any member)
-- ---------------------------------------------------------------------------
-- Returns the attachments the message carried, so the sender's app can remove the files too.
create or replace function politique.delete_message(mid uuid, for_all boolean default false) returns jsonb
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid(); m messages%rowtype; latest timestamptz;
begin
  if me is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into m from messages where id = mid for update;
  if not found or not is_conversation_member(m.conversation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if not coalesce(for_all, false) then
    insert into message_hides (user_id, message_id, conversation_id)
    values (me, mid, m.conversation_id)
    on conflict do nothing;
    return '[]'::jsonb;
  end if;

  if m.sender_id <> me then raise exception 'forbidden' using errcode = '42501'; end if;
  if m.deleted_at is not null then return '[]'::jsonb; end if;
  if exists (select 1 from reports r where r.message_id = mid) then
    insert into message_archive (message_id, conversation_id, sender_id, text, media, reason)
    values (m.id, m.conversation_id, m.sender_id, m.text, m.media, 'delete');
  end if;
  update messages set deleted_at = now(), text = '', media = '[]'::jsonb, edited_at = null where id = mid;
  delete from message_reactions where message_id = mid;

  -- The conversation is dated by its newest remaining message, so the list and the unread badge
  -- follow. A one-to-one conversation left with no message leaves both lists, as before its first.
  if (select last_message_at from conversations where id = m.conversation_id) = m.created_at then
    select max(created_at) into latest from messages where conversation_id = m.conversation_id and deleted_at is null;
    update conversations set last_message_at = latest where id = m.conversation_id;
  end if;
  return m.media;
end $$;
revoke execute on function politique.delete_message(uuid, boolean) from public, anon;
grant execute on function politique.delete_message(uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Delivered
-- ---------------------------------------------------------------------------
-- Everything in these conversations (one, or all of the member's when cid is null) has reached
-- the member's device. Only rows with something new are written. The server, acting for a phone's
-- notification extension (service role), names the member in `who`; anyone else is themselves.
create or replace function politique.mark_delivered(cid uuid default null, who uuid default null) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := case when request_role() = 'service_role' then who else auth.uid() end;
begin
  if me is null then return; end if;
  update conversation_members cm
     set delivered_at = now()
    from conversations c
   where c.id = cm.conversation_id
     and cm.user_id = me
     and (cid is null or cm.conversation_id = cid)
     and c.last_message_at is not null
     and (cm.delivered_at is null or cm.delivered_at < c.last_message_at);
end $$;
revoke execute on function politique.mark_delivered(uuid, uuid) from public, anon;
grant execute on function politique.mark_delivered(uuid, uuid) to authenticated, service_role;

-- The sender has their own message: their delivered mark moves with what they send. Everything
-- else is as in 0017.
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
  insert into notifications (user_id, actor_id, type, ref_id)
  select cm.user_id, new.sender_id, 'message'::notification_type, new.conversation_id
  from conversation_members cm where cm.conversation_id = new.conversation_id and cm.user_id <> new.sender_id and not cm.muted;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Posts: editable for 5 minutes (was an hour). Everything else is as in 0007.
-- ---------------------------------------------------------------------------
create or replace function politique.edit_post(pid uuid, new_text text) returns politique.posts
language plpgsql security definer set search_path = politique, extensions, public as $$
declare p posts%rowtype; body text := btrim(coalesce(new_text, ''));
begin
  select * into p from posts where id = pid for update;
  if not found or auth.uid() is null or p.author_id <> auth.uid() or p.deleted_at is not null or p.is_hidden or is_suspended(auth.uid()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p.created_at < now() - interval '5 minutes' then raise exception 'edit_window' using errcode = 'P0001'; end if;
  if char_length(body) > 1000 or (body = '' and p.media = '[]'::jsonb) then raise exception 'invalid' using errcode = 'P0001'; end if;
  if exists (select 1 from polls where post_id = pid and votes_count > 0) then raise exception 'poll_has_votes' using errcode = 'P0001'; end if;
  if body = p.text then return p; end if;
  if (select count(*) from post_edits where post_id = pid) >= 5 then raise exception 'edit_limit' using errcode = 'P0001'; end if;
  insert into post_edits (post_id, text, created_at) values (pid, p.text, coalesce(p.edited_at, p.created_at));
  -- The preview card goes when its link is no longer in the text; the server attaches a fresh one.
  update posts set text = body, edited_at = now(),
         link = case when link is not null and position(link ->> 'url' in body) > 0 then link else null end
   where id = pid returning * into p;
  return p;
end $$;
