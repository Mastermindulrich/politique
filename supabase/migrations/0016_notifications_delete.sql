-- POLITIQUE: let a member delete their own notifications (December 2026).
--
-- The notifications table only allowed select and update, so nothing could ever be
-- removed from the list: it just grew. A member may now delete their own rows, one at
-- a time (swipe) or all at once ("Tout effacer").
--
-- Only the member's own rows: the policy is scoped to user_id, exactly like the two
-- policies already there.

set search_path = politique, extensions, public;

drop policy if exists notifications_delete on politique.notifications;
create policy notifications_delete on politique.notifications
  for delete
  using (user_id = (select auth.uid()));
