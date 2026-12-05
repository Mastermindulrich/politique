-- POLITIQUE: let members write their own view of a conversation (December 2026).
--
-- 0012 took away the blanket UPDATE on conversation_members and gave back two columns only,
-- last_read_at and muted. 0017 then added pinned_at, archived_at, marked_unread and
-- read_receipt_at, and the app writes them, but nobody was given the right to. Postgres refuses
-- the whole statement when one column is not allowed, so since 0017:
--   * opening a conversation no longer saved that it had been read (the unread badge on Messages
--     came back on every refresh, with nothing unread in the list);
--   * pinning, archiving and "mark as unread" answered with an error;
--   * the other member's ticks only turned to "read" when the reader wrote back.
--
-- Row level security is unchanged: members_update_own still limits every write to the member's
-- own row. These four columns are that member's own view and their own read mark.

grant update (pinned_at, archived_at, marked_unread, read_receipt_at)
  on politique.conversation_members to authenticated;
