-- POLITIQUE: likes and reposts reach your phone by default.
--
-- Until now a like or a repost only showed in the app unless the member turned
-- push on for it in Settings. Members expect a push for every reaction to their
-- posts, so the default is now "on" for every category. Members who already
-- chose a setting keep their choice (an explicit value in notification_prefs
-- always wins over the default).

set search_path = politique, extensions, public;

create or replace function notif_default(cat text, for_push boolean) returns boolean
language sql immutable set search_path = politique, extensions, public as $$
  select true
$$;
