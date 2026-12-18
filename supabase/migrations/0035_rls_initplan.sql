-- 0035: row checks read "who is asking" once per query, not once per row.
--
-- Supabase's linter (auth_rls_initplan) flagged 14 policies; 13 are fixed here: a bare
-- auth.uid() (or politique.is_moderator()) inside a policy is evaluated for EVERY row
-- the query touches. Wrapped in (select ...), Postgres turns it into an InitPlan that
-- runs once per statement and reuses the value, which is how Supabase documents RLS
-- at scale (https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select).
--
-- profiles_read is deliberately NOT wrapped: profiles_update_own's WITH CHECK reads
-- profiles again, and Postgres refuses ("infinite recursion detected in policy") when a
-- policy that is being expanded leads back to a policy with a sub-select on the same
-- table. It costs nothing anyway: "deleted_at is null" comes first in its OR, so
-- auth.uid() is only evaluated for deleted accounts. tests/rls-initplan.test.mjs runs a
-- read, insert, update and delete on every table to prove no policy loops.
--
-- Nothing about WHO can read or write what changes: each policy keeps the exact same
-- logic, only the calls are wrapped. ALTER POLICY swaps the expressions in place, so
-- there is never a moment without the policy. Safe to run twice.

alter policy profiles_update_own on politique.profiles
  using (id = (select auth.uid()))
  with check (
    (id = (select auth.uid()))
    and (is_admin = (select p.is_admin from politique.profiles p where p.id = (select auth.uid())))
    and (is_moderator = (select p.is_moderator from politique.profiles p where p.id = (select auth.uid())))
    and (verified = (select p.verified from politique.profiles p where p.id = (select auth.uid())))
    and (account_type = (select p.account_type from politique.profiles p where p.id = (select auth.uid())))
    and (not (suspended_until is distinct from (select p.suspended_until from politique.profiles p where p.id = (select auth.uid()))))
  );

alter policy post_impressions_own on politique.post_impressions
  using (user_id = (select auth.uid()));

alter policy not_interested_own on politique.not_interested
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter policy muted_words_own on politique.muted_words
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter policy follow_packs_own on politique.follow_packs
  with check ((created_by = (select auth.uid())) and (not politique.is_suspended((select auth.uid()))));

alter policy follow_packs_edit on politique.follow_packs
  using ((created_by = (select auth.uid())) or (select politique.is_moderator()));

alter policy follow_packs_del on politique.follow_packs
  using ((created_by = (select auth.uid())) or (select politique.is_moderator()));

alter policy follow_pack_members_own on politique.follow_pack_members
  using (exists (select 1 from politique.follow_packs k where k.id = follow_pack_members.pack_id and k.created_by = (select auth.uid())))
  with check (exists (select 1 from politique.follow_packs k where k.id = follow_pack_members.pack_id and k.created_by = (select auth.uid())));

alter policy message_hides_own on politique.message_hides
  using (user_id = (select auth.uid()));

alter policy live_guests_read on politique.live_guests
  using ((status = 'live') or (user_id = (select auth.uid()))
    or exists (select 1 from politique.lives l where l.id = live_guests.live_id and l.author_id = (select auth.uid())));

alter policy members_read on politique.conversation_members
  using ((user_id = (select auth.uid())) or politique.was_conversation_member(conversation_id));

alter policy commune_showcases_write on politique.commune_showcases
  with check (politique.can_edit_showcase(commune_id) and (updated_by = (select auth.uid())));

alter policy commune_showcases_update on politique.commune_showcases
  using (politique.can_edit_showcase(commune_id))
  with check (politique.can_edit_showcase(commune_id) and (updated_by = (select auth.uid())));
