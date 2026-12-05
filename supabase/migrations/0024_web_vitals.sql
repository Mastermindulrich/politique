-- 0024: speed as members feel it, measured on their own phones with web-vitals (Google,
-- Apache-2.0). Each page view may send its load time (LCP), tap delay (INP), layout jumps (CLS),
-- first byte (TTFB) and first paint (FCP). No member id, no IP, no full URL: only the kind of page
-- (/p/[id], not the post), the device kind and the connection type. Kept 30 days.
-- The owner and admins read the summary in /controle?onglet=vitesse.
--
-- Needs 0001. Safe to run twice.

set search_path = politique, extensions, public;

create table if not exists web_vitals (
  id          bigint generated always as identity primary key,
  route       text not null check (char_length(route) <= 80),
  metric      text not null check (metric in ('LCP', 'INP', 'CLS', 'TTFB', 'FCP')),
  value       real not null check (value >= 0 and value < 600000),
  rating      text check (rating in ('good', 'needs-improvement', 'poor')),
  device      text not null check (device in ('app', 'mobile', 'desktop')),
  connection  text check (char_length(connection) <= 10),
  created_at  timestamptz not null default now()
);
create index if not exists web_vitals_time on web_vitals(created_at desc);

alter table web_vitals enable row level security;
-- Written only by the server (service role, /api/vitals); read only through the summary below.
revoke all on web_vitals from anon, authenticated;
grant all on web_vitals to service_role;

-- 75th percentile per page kind and metric (the figure Google uses), for the last `days` days.
create or replace function web_vitals_summary(days int default 7)
returns table (route text, metric text, device text, p75 real, samples bigint, good_share real)
language sql stable security definer set search_path = politique, extensions, public as $$
  select v.route, v.metric, v.device,
         percentile_cont(0.75) within group (order by v.value)::real,
         count(*),
         (count(*) filter (where v.rating = 'good'))::real / greatest(count(*), 1)
  from web_vitals v
  where (select is_owner or is_admin from profiles where id = auth.uid())
    and v.created_at > now() - make_interval(days => least(greatest(days, 1), 30))
  group by v.route, v.metric, v.device
  having count(*) >= 3
  order by count(*) desc;
$$;
revoke all on function web_vitals_summary(int) from public, anon;
grant execute on function web_vitals_summary(int) to authenticated;

-- Older than 30 days: dropped (called by the daily cron).
create or replace function purge_web_vitals() returns void
language sql security definer set search_path = politique, extensions, public as $$
  delete from web_vitals where created_at < now() - interval '30 days';
$$;
revoke all on function purge_web_vitals() from public, anon, authenticated;
grant execute on function purge_web_vitals() to service_role;
