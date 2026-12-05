-- 0025: the server could not write call usage counters.
-- 0018 created call_stats with `revoke all ... from anon, authenticated` and no grant to
-- service_role. lib/call-actions.ts writes it with the service client, so every insert,
-- read and update was refused ("permission denied for table call_stats") and the command
-- center's call totals stayed at 0. Members still have no access (RLS on, no policy).
set search_path = politique, extensions, public;

grant select, insert, update on call_stats to service_role;
