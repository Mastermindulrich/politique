-- Reactions, stickers and GIFs in direct messages (Ulrich, 2026-12-01).
--
-- 1. message_reactions: one reaction (an emoji) per member and per message, WhatsApp-style:
--    choosing another emoji replaces it, choosing the same one again removes it. Members of
--    the conversation see them; nobody writes the table directly, only set_message_reaction()
--    does, after checking membership, suspension, the "messages" switch and the rate limit.
-- 2. messages.media accepts two new kinds of item, each alone in its message:
--      { "type": "sticker", "id": "noto/1f602" | "politique/akwaba" }   (files ship with the site)
--      { "type": "gif", "id": "...", "url": "https://media.giphy.com/...", "width": 200, "height": 150 }
--    Photos and files keep the rules of 0006 (own folder of the conversation, no url).
set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- 1. Reactions
-- ---------------------------------------------------------------------------
create table if not exists message_reactions (
  message_id      uuid not null references messages(id) on delete cascade,
  user_id         uuid not null references profiles(id) on delete cascade,
  -- Copied from the message by set_message_reaction(): lets the app listen to one conversation.
  conversation_id uuid not null references conversations(id) on delete cascade,
  -- One emoji (with its variation selectors and joiners): no letters, digits, spaces or markup.
  emoji           text not null check (octet_length(emoji) between 1 and 32 and emoji !~ '[A-Za-z0-9[:space:]<>&"''`/\\]'),
  created_at      timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists message_reactions_conv on message_reactions(conversation_id);
create index if not exists message_reactions_user_time on message_reactions(user_id, created_at desc);

alter table message_reactions enable row level security;
drop policy if exists message_reactions_read on message_reactions;
create policy message_reactions_read on message_reactions for select to authenticated
  using ((select politique.is_conversation_member(conversation_id)));

-- Read only for members; every change goes through the function below.
revoke all on message_reactions from anon;
revoke insert, update, delete on message_reactions from authenticated;
grant select on message_reactions to authenticated;
grant all on message_reactions to service_role;

create or replace trigger rate_message_reactions before insert on message_reactions
  for each row execute function trg_rate_limit('user_id', '60', '1 minute', '1500', '1 day');

-- Set (or with reaction = null, remove) the current member's reaction to a message.
-- Returns the reaction now stored, or null when there is none.
create or replace function set_message_reaction(mid uuid, reaction text) returns text
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid(); cid uuid;
begin
  if me is null or is_suspended(me) or not feature_allowed('messages') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select conversation_id into cid from messages where id = mid and deleted_at is null;
  if cid is null or not is_conversation_member(cid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  reaction := nullif(btrim(coalesce(reaction, '')), '');
  if reaction is null then
    delete from message_reactions where message_id = mid and user_id = me;
    return null;
  end if;
  insert into message_reactions (message_id, user_id, conversation_id, emoji)
  values (mid, me, cid, reaction)
  on conflict (message_id, user_id) do update set emoji = excluded.emoji, created_at = now();
  return reaction;
end $$;
revoke execute on function set_message_reaction(uuid, text) from public, anon;
grant execute on function set_message_reaction(uuid, text) to authenticated, service_role;

-- Live updates (new and changed reactions; removals travel as a broadcast on the chat channel).
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'politique' and tablename = 'message_reactions') then
    alter publication supabase_realtime add table message_reactions;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Stickers and GIFs in messages.media
-- ---------------------------------------------------------------------------
create or replace function dm_media_ok(cid uuid, sender uuid, media jsonb) returns boolean
language sql immutable set search_path = politique, extensions, public as $$
  select jsonb_typeof(media) = 'array'
    and jsonb_array_length(media) <= 10
    and not exists (
      select 1 from jsonb_array_elements(media) m
      where jsonb_typeof(m) <> 'object'
         or length(coalesce(m->>'name', '')) > 200
         or case coalesce(m->>'type', '')
              when 'image' then coalesce(m->>'path', '') !~ ('^' || cid::text || '/' || sender::text || '/[A-Za-z0-9._-]{1,120}$') or m ? 'url'
              when 'file'  then coalesce(m->>'path', '') !~ ('^' || cid::text || '/' || sender::text || '/[A-Za-z0-9._-]{1,120}$') or m ? 'url'
              -- Stickers ship with the site: a pack and a name, nothing to fetch elsewhere.
              when 'sticker' then coalesce(m->>'id', '') !~ '^(noto|politique)/[a-z0-9-]{1,40}$' or m ? 'path' or m ? 'url'
              -- GIFs come from GIPHY's own servers only.
              when 'gif' then coalesce(m->>'url', '') !~ '^https://(media[0-9]?|i)\.giphy\.com/[A-Za-z0-9_./?=&%-]+$'
                           or length(m->>'url') > 400 or length(coalesce(m->>'id', '')) > 80 or m ? 'path'
              else true
            end)
    -- A sticker or a GIF is a message on its own.
    and (jsonb_array_length(media) = 1 or not exists (
      select 1 from jsonb_array_elements(media) m where m->>'type' in ('sticker', 'gif')))
$$;
grant execute on function dm_media_ok(uuid, uuid, jsonb) to authenticated, service_role;
