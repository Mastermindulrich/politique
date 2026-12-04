-- POLITIQUE: the messaging habits people already have (December 2026).
--
-- What it adds:
--   * Replying to one message in particular, quoted above the answer.
--   * Pinning a conversation to the top, archiving one out of the way, and marking one
--     unread again after reading it. Muting was already there.
--   * An index for searching inside a conversation.
--
-- Read receipts need nothing new: conversation_members.last_read_at already says how far
-- each member has read, and a message counts as read once the other member's last_read_at
-- has passed it.

set search_path = politique, extensions, public;

-- The message this one answers. "on delete set null": deleting the quoted message leaves
-- the answer standing, without its quote, rather than taking it down too.
alter table politique.messages
  add column if not exists reply_to uuid references politique.messages (id) on delete set null;

create index if not exists messages_reply_to_idx
  on politique.messages (reply_to)
  where reply_to is not null;

-- Pinned, archived and "unread again", each the member's own view of the conversation.
alter table politique.conversation_members
  add column if not exists pinned_at timestamptz,
  add column if not exists archived_at timestamptz,
  add column if not exists marked_unread boolean not null default false;

-- Searching inside one conversation: the text of that conversation's messages.
create index if not exists messages_text_search_idx
  on politique.messages using gin (to_tsvector('simple', text));

-- Read receipts, and the choice to send none.
--
-- "Read" is kept apart from "how far I have read": last_read_at is what clears the unread dot and
-- must always be written, while read_receipt_at is what the other member is shown. A member who
-- turns receipts off writes nothing to read_receipt_at, so there is no record of their reading to
-- reveal, now or later. In exchange they stop seeing the other member's ticks, as on WhatsApp.
alter table politique.conversation_members
  add column if not exists read_receipt_at timestamptz;

alter table politique.profiles
  add column if not exists read_receipts boolean not null default true;

-- Members who already read conversations keep their ticks: the setting starts on for everyone, so
-- what was already visible stays visible rather than appearing to be withdrawn.
update politique.conversation_members
  set read_receipt_at = last_read_at
  where read_receipt_at is null and last_read_at is not null;

-- Writing a reply says you have read what came before, so the sender's own read mark moves with
-- the message they send. The receipt only moves for a member who sends receipts; everything else
-- in this function is as it was in 0001.
create or replace function politique.trg_messages() returns trigger language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  update conversations set last_message_at = new.created_at where id = new.conversation_id;
  update conversation_members cm
     set last_read_at = new.created_at,
         read_receipt_at = case
           when coalesce((select p.read_receipts from profiles p where p.id = new.sender_id), true)
           then new.created_at else cm.read_receipt_at end
   where cm.conversation_id = new.conversation_id and cm.user_id = new.sender_id;
  insert into notifications (user_id, actor_id, type, ref_id)
  select cm.user_id, new.sender_id, 'message'::notification_type, new.conversation_id
  from conversation_members cm where cm.conversation_id = new.conversation_id and cm.user_id <> new.sender_id and not cm.muted;
  return new;
end $$;

-- Live ticks: the other member's read mark reaches the open conversation at once. RLS still
-- decides what each listener is allowed to see, as it does for messages and reactions.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'politique' and tablename = 'conversation_members') then
    alter publication supabase_realtime add table conversation_members;
  end if;
end $$;
