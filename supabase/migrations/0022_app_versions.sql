-- 0022: which build of the iPhone and Android apps each phone runs, and a minimum build.
--
-- Ulrich (2026-12-05): "make everyone who uses the mobile app update to the current version upon
-- opening the app" and "how many have the most current version". The apps never reported their
-- build, so neither question could be answered.
--
--   * app_installs: one row per app install (a random id kept on the phone), with its platform,
--     version, build and when it was last opened. Written only by the server (service role).
--   * site_settings key 'app_update': the minimum build per platform and the link to the update.
--     A phone below the minimum gets a screen it cannot close until it updates.
--   * owner_app_builds(): how many installs run each build. Owner only.
--
-- Additive: one new table, one new function, and owner_set_setting accepts one more key.

set search_path = politique, extensions, public;

create table if not exists app_installs (
  install_id text primary key check (length(install_id) between 8 and 64),
  user_id    uuid references profiles(id) on delete set null,
  platform   text not null check (platform in ('ios', 'android')),
  version    text not null default '' check (length(version) <= 32),
  build      integer not null check (build >= 0),
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now()
);
create index if not exists app_installs_last_seen on app_installs(last_seen desc);
alter table app_installs enable row level security;
revoke all on app_installs from anon, authenticated;
-- New tables in this schema get no default privileges: the server needs this grant to write.
grant select, insert, update, delete on app_installs to service_role;

-- Installs seen in the last `days` days, per platform and build. No member ids leave this function.
create or replace function owner_app_builds(days int default 30)
returns table (platform text, build int, version text, installs bigint, members bigint, last_seen timestamptz)
language plpgsql stable security definer set search_path = politique, extensions, public as $$
begin
  if not is_owner() then raise exception 'forbidden'; end if;
  return query
    select i.platform, i.build, max(i.version), count(*), count(distinct i.user_id), max(i.last_seen)
    from app_installs i
    where i.last_seen > now() - make_interval(days => greatest(1, least(days, 365)))
    group by i.platform, i.build
    order by i.platform, i.build desc;
end $$;
revoke execute on function owner_app_builds(int) from public, anon;
grant execute on function owner_app_builds(int) to authenticated;

-- Same function as 0003, plus the 'app_update' key:
--   { "ios_min": 44, "android_min": 0, "ios_url": "itms-beta://…", "android_url": "https://play.google.com/…" }
create or replace function owner_set_setting(k text, v jsonb) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if not is_owner() then raise exception 'forbidden'; end if;
  if k not in ('signups_open','posting','interactions','messages','interpellations','promises','ideas','barometer',
               'media_uploads','verification_requests','maintenance','announcement','app_update') then raise exception 'invalid'; end if;
  if k = 'announcement' then
    if jsonb_typeof(v) <> 'object' or length(coalesce(v->>'fr','')) > 280 or length(coalesce(v->>'en','')) > 280
       or coalesce(v->>'tone','info') not in ('info','warning') then raise exception 'invalid'; end if;
  elsif k = 'app_update' then
    if jsonb_typeof(v) <> 'object'
       or jsonb_typeof(coalesce(v->'ios_min', '0'::jsonb)) <> 'number'
       or jsonb_typeof(coalesce(v->'android_min', '0'::jsonb)) <> 'number'
       or length(coalesce(v->>'ios_url','')) > 300 or length(coalesce(v->>'android_url','')) > 300
       then raise exception 'invalid'; end if;
  elsif jsonb_typeof(v) <> 'boolean' then raise exception 'invalid';
  end if;
  insert into site_settings (key, value, updated_at, updated_by) values (k, v, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  insert into admin_log (actor_id, action, details) values (auth.uid(), 'setting', jsonb_build_object('key', k, 'value', v));
end $$;
