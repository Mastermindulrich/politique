-- POLITIQUE: useful every day (December 2026).
--
-- What it adds:
--   * "Ma commune" services: commune alerts (weather, outages, roads...), on-duty
--     pharmacies, official prices of the month, jobs and exams.
--   * Neighbourhood reports: the idea box now also takes "problems" (a pothole,
--     rubbish, a broken streetlight...), with a category, a photo and a place.
--     The author is told when the town hall changes the status.
--   * Personal reminders: the expiry date of an ID card, passport, licence...
--     A daily job tells the owner 90, 30 and 7 days before (and on the day).
--   * Blocking that works like X: a block also drops follows both ways, and a
--     member can see that someone blocked them (block_state).
--   * The @politique assistant's request log (server only).
--
-- New notification types: alert, reminder, report_update.

set search_path = politique, extensions, public;

alter type notification_type add value if not exists 'alert';
alter type notification_type add value if not exists 'reminder';
alter type notification_type add value if not exists 'report_update';

-- Who may publish a service notice (alert, pharmacy, price, job offer): moderators,
-- and verified institutions, officials and media.
create or replace function can_publish_service() returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select coalesce(is_moderator() or (select verified and account_type in ('institution', 'elu', 'media') from profiles where id = auth.uid()), false)
$$;

-- An elected official (or the office account) of a commune.
create or replace function is_commune_official(cid smallint) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select cid is not null and exists (
    select 1 from officials o where o.commune_id = cid and (o.profile_id = auth.uid() or o.personal_profile_id = auth.uid()))
$$;

-- ---------------------------------------------------------------------------
-- 1. Commune alerts
-- ---------------------------------------------------------------------------
create table if not exists commune_alerts (
  id          uuid primary key default gen_random_uuid(),
  commune_id  smallint references ci_communes(id),          -- null: the whole country
  kind        text not null check (kind in ('meteo', 'inondation', 'electricite', 'eau', 'route', 'sante', 'securite', 'evenement', 'autre')),
  level       text not null default 'info' check (level in ('info', 'vigilance', 'urgent')),
  title       text not null check (char_length(title) between 5 and 140),
  body        text not null default '' check (char_length(body) <= 1500),
  source_url  text check (source_url is null or source_url ~ '^https://'),
  source_label text check (char_length(source_label) <= 120),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz,
  author_id   uuid references profiles(id) on delete set null,
  cancelled_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists commune_alerts_commune on commune_alerts(commune_id, starts_at desc);
alter table commune_alerts enable row level security;
drop policy if exists commune_alerts_read on commune_alerts;
create policy commune_alerts_read on commune_alerts for select using (cancelled_at is null or (select politique.is_moderator()));
drop policy if exists commune_alerts_insert on commune_alerts;
create policy commune_alerts_insert on commune_alerts for insert with check (
  author_id = (select auth.uid()) and not is_suspended((select auth.uid()))
  and ((select politique.is_moderator())
       or (commune_id is not null and (politique.is_commune_official(commune_id) or (select politique.can_publish_service())))));
drop policy if exists commune_alerts_update on commune_alerts;
create policy commune_alerts_update on commune_alerts for update
  using ((select politique.is_moderator()) or author_id = (select auth.uid()))
  with check ((select politique.is_moderator()) or author_id = (select auth.uid()));
revoke update on commune_alerts from authenticated, anon;
grant update (title, body, ends_at, cancelled_at, source_url, source_label, level) on commune_alerts to authenticated;

-- A new alert reaches the members who vote in that commune (the match stays inside
-- the database; nobody learns who lives where). Country-wide alerts reach everyone.
create or replace function trg_commune_alerts_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.cancelled_at is not null then return new; end if;
  if new.commune_id is null then
    insert into notifications (user_id, actor_id, type, ref_id)
    select p.id, null, 'alert'::notification_type, new.id from profiles p where p.deleted_at is null limit 200000;
  else
    insert into notifications (user_id, actor_id, type, ref_id)
    select pp.user_id, null, 'alert'::notification_type, new.id
    from private_profiles pp where pp.vote_commune_id = new.commune_id limit 200000;
  end if;
  return new;
end $$;
drop trigger if exists commune_alerts_notify on commune_alerts;
create trigger commune_alerts_notify after insert on commune_alerts for each row execute function trg_commune_alerts_notify();

-- ---------------------------------------------------------------------------
-- 2. On-duty pharmacies (pharmacies de garde), one row per pharmacy and week
-- ---------------------------------------------------------------------------
create table if not exists pharmacies_garde (
  id          uuid primary key default gen_random_uuid(),
  commune_id  smallint references ci_communes(id),
  zone        text not null check (char_length(zone) <= 120),   -- "COCODY - II PLATEAUX" as published
  name        text not null check (char_length(name) between 2 and 120),
  phone       text check (char_length(phone) <= 60),
  place       text check (char_length(place) <= 200),            -- landmark / address
  starts_on   date not null,
  ends_on     date not null check (ends_on >= starts_on),
  source_label text not null check (char_length(source_label) <= 120),
  source_url  text check (source_url is null or source_url ~ '^https://'),
  created_at  timestamptz not null default now()
);
create index if not exists pharmacies_garde_week on pharmacies_garde(ends_on desc, commune_id);
alter table pharmacies_garde enable row level security;
drop policy if exists pharmacies_garde_read on pharmacies_garde;
create policy pharmacies_garde_read on pharmacies_garde for select using (true);
drop policy if exists pharmacies_garde_write on pharmacies_garde;
create policy pharmacies_garde_write on pharmacies_garde for all using ((select politique.is_moderator())) with check ((select politique.is_moderator()));

-- ---------------------------------------------------------------------------
-- 3. Official prices of the month (fuel, butane...)
-- ---------------------------------------------------------------------------
create table if not exists price_notices (
  id          uuid primary key default gen_random_uuid(),
  product     text not null check (product ~ '^[a-z0-9_]{2,40}$'),
  label       text not null check (char_length(label) <= 80),
  unit        text not null check (char_length(unit) <= 40),
  price_fcfa  numeric(12, 3) not null check (price_fcfa > 0),
  valid_from  date not null,
  valid_to    date,
  source_label text not null check (char_length(source_label) <= 160),
  source_url  text check (source_url is null or source_url ~ '^https://'),
  created_at  timestamptz not null default now(),
  unique (product, valid_from)
);
alter table price_notices enable row level security;
drop policy if exists price_notices_read on price_notices;
create policy price_notices_read on price_notices for select using (true);
drop policy if exists price_notices_write on price_notices;
create policy price_notices_write on price_notices for all using ((select politique.is_moderator())) with check ((select politique.is_moderator()));

-- December 2026, set by the Ministry of Mines, Petroleum and Energy (order of 30 November 2026).
insert into price_notices (product, label, unit, price_fcfa, valid_from, valid_to, source_label, source_url) values
  ('super', 'Super sans plomb', 'litre', 905, '2026-12-01', '2026-12-31', 'Arrêté du ministère des Mines, du Pétrole et de l''Énergie, 30 novembre 2026', 'https://www.monsite225.com/actualites/carburant-decembre-2026-prix-inchanges/'),
  ('gasoil', 'Gasoil', 'litre', 725, '2026-12-01', '2026-12-31', 'Arrêté du ministère des Mines, du Pétrole et de l''Énergie, 30 novembre 2026', 'https://www.monsite225.com/actualites/carburant-decembre-2026-prix-inchanges/'),
  ('petrole', 'Pétrole lampant', 'litre', 780, '2026-12-01', '2026-12-31', 'Arrêté du ministère des Mines, du Pétrole et de l''Énergie, 30 novembre 2026', 'https://www.monsite225.com/actualites/carburant-decembre-2026-prix-inchanges/'),
  ('butane_6', 'Gaz butane 6 kg', 'bouteille', 2000, '2026-12-01', '2026-12-31', 'Arrêté du ministère des Mines, du Pétrole et de l''Énergie, 30 novembre 2026', 'https://www.monsite225.com/actualites/carburant-decembre-2026-prix-inchanges/'),
  ('butane_12', 'Gaz butane 12,5 kg', 'bouteille', 5200, '2026-12-01', '2026-12-31', 'Arrêté du ministère des Mines, du Pétrole et de l''Énergie, 30 novembre 2026', 'https://www.monsite225.com/actualites/carburant-decembre-2026-prix-inchanges/')
on conflict (product, valid_from) do nothing;

-- ---------------------------------------------------------------------------
-- 4. Jobs, exams, internships, training, scholarships
-- ---------------------------------------------------------------------------
create table if not exists opportunities (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('emploi', 'concours', 'stage', 'formation', 'bourse', 'benevolat')),
  title        text not null check (char_length(title) between 5 and 160),
  organisation text not null check (char_length(organisation) between 2 and 160),
  commune_id   smallint references ci_communes(id),          -- null: national or several places
  place        text check (char_length(place) <= 160),
  description  text not null default '' check (char_length(description) <= 4000),
  url          text check (url is null or url ~ '^https://'),
  contact      text check (char_length(contact) <= 200),
  deadline     date,
  source_label text check (char_length(source_label) <= 160),
  author_id    uuid references profiles(id) on delete set null,
  is_hidden    boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists opportunities_recent on opportunities(created_at desc);
create index if not exists opportunities_commune on opportunities(commune_id, deadline);
create index if not exists opportunities_title_trgm on opportunities using gin (title gin_trgm_ops);
alter table opportunities enable row level security;
drop policy if exists opportunities_read on opportunities;
create policy opportunities_read on opportunities for select using (not is_hidden or (select politique.is_moderator()));
drop policy if exists opportunities_insert on opportunities;
create policy opportunities_insert on opportunities for insert with check (
  author_id = (select auth.uid()) and not is_suspended((select auth.uid())) and (select politique.can_publish_service()));
drop policy if exists opportunities_update on opportunities;
create policy opportunities_update on opportunities for update
  using ((select politique.is_moderator()) or author_id = (select auth.uid()))
  with check ((select politique.is_moderator()) or author_id = (select auth.uid()));
drop policy if exists opportunities_delete on opportunities;
create policy opportunities_delete on opportunities for delete using ((select politique.is_moderator()) or author_id = (select auth.uid()));
create or replace function trg_opportunities_before() returns trigger language plpgsql set search_path = politique, extensions, public as $$
begin
  if is_untrusted() and not is_moderator() then new.is_hidden := coalesce(old.is_hidden, false); end if;
  return new;
end $$;
drop trigger if exists opportunities_before on opportunities;
create trigger opportunities_before before insert or update on opportunities for each row execute function trg_opportunities_before();

-- ---------------------------------------------------------------------------
-- 5. Neighbourhood reports in the idea box
-- ---------------------------------------------------------------------------
alter table propositions add column if not exists kind text not null default 'idee' check (kind in ('idee', 'signalement'));
alter table propositions add column if not exists category text check (category in
  ('voirie', 'eclairage', 'ordures', 'eau', 'electricite', 'inondation', 'securite', 'sante', 'transport', 'ecole', 'autre'));
alter table propositions add column if not exists place text check (char_length(place) <= 160);
alter table propositions add column if not exists photo_url text check (photo_url is null or photo_url ~ '^https://');
alter table propositions add column if not exists status_changed_at timestamptz;
create index if not exists propositions_kind on propositions(commune_id, kind, created_at desc);

-- The town hall's answer reaches the author.
create or replace function trg_propositions_status_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.status is distinct from old.status then
    new.status_changed_at := now();
    if new.author_id <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid) then
      insert into notifications (user_id, actor_id, type, ref_id) values (new.author_id, null, 'report_update', new.id);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists propositions_status_notify on propositions;
create trigger propositions_status_notify before update on propositions for each row execute function trg_propositions_status_notify();

-- ---------------------------------------------------------------------------
-- 6. Document reminders (private: only the owner ever reads them)
-- ---------------------------------------------------------------------------
create table if not exists document_reminders (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles(id) on delete cascade,
  doc_type    text not null check (doc_type in ('cni', 'passeport', 'permis', 'carte_grise', 'visite_technique', 'assurance_auto', 'carte_resident', 'cmu', 'carte_consulaire', 'visa', 'autre')),
  label       text check (char_length(label) <= 80),
  expires_on  date not null,
  last_notice smallint,        -- last reminder sent: 90, 30, 7 or 0 days before
  created_at  timestamptz not null default now()
);
create index if not exists document_reminders_user on document_reminders(user_id);
create index if not exists document_reminders_due on document_reminders(expires_on);
alter table document_reminders enable row level security;
drop policy if exists document_reminders_own on document_reminders;
create policy document_reminders_own on document_reminders for all using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on document_reminders from anon;
revoke update on document_reminders from authenticated;
grant update (doc_type, label, expires_on) on document_reminders to authenticated;
create or replace function trg_document_reminders_reset() returns trigger language plpgsql set search_path = politique, extensions, public as $$
begin
  if tg_op = 'INSERT' or new.expires_on is distinct from old.expires_on then new.last_notice := null; end if;
  return new;
end $$;
drop trigger if exists document_reminders_reset on document_reminders;
create trigger document_reminders_reset before insert or update on document_reminders for each row execute function trg_document_reminders_reset();
create or replace function document_reminders_limit() returns trigger language plpgsql set search_path = politique, extensions, public as $$
begin
  if (select count(*) from document_reminders where user_id = new.user_id) >= 30 then
    raise exception 'too_many_reminders' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists document_reminders_cap on document_reminders;
create trigger document_reminders_cap before insert on document_reminders for each row execute function document_reminders_limit();

-- Run once a day (pg_cron below). Sends at most one notice per threshold.
create or replace function send_document_reminders() returns integer
language plpgsql security definer set search_path = politique, extensions, public as $$
declare r record; d int; step smallint; n int := 0;
begin
  for r in select * from document_reminders where expires_on between current_date - 1 and current_date + 90 loop
    d := r.expires_on - current_date;
    step := case when d <= 0 then 0 when d <= 7 then 7 when d <= 30 then 30 else 90 end;
    if r.last_notice is null or step < r.last_notice then
      insert into notifications (user_id, actor_id, type, ref_id) values (r.user_id, null, 'reminder', r.id);
      update document_reminders set last_notice = step where id = r.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function send_document_reminders() from anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('politique-document-reminders', '0 7 * * *', 'select politique.send_document_reminders()');
  end if;
exception when others then null;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Notification categories: alerts, reminders; report updates are "civic"
-- ---------------------------------------------------------------------------
create or replace function notif_category(t notification_type) returns text
language sql immutable set search_path = politique, extensions, public as $$
  select case t::text
    when 'like' then 'likes'
    when 'repost' then 'reposts'
    when 'reply' then 'replies'
    when 'quote' then 'replies'
    when 'mention' then 'mentions'
    when 'follow' then 'follows'
    when 'following_post' then 'following_posts'
    when 'official_post' then 'official_posts'
    when 'message' then 'messages'
    when 'interpellation_answer' then 'civic'
    when 'poll_end' then 'civic'
    when 'report_update' then 'civic'
    when 'alert' then 'alerts'
    when 'reminder' then 'reminders'
    else 'account'
  end
$$;

-- ---------------------------------------------------------------------------
-- 8. Blocking like X
-- ---------------------------------------------------------------------------
create or replace function trg_blocks_after() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  delete from follows where (follower_id = new.blocker_id and followee_id = new.blocked_id)
                         or (follower_id = new.blocked_id and followee_id = new.blocker_id);
  return new;
end $$;
drop trigger if exists blocks_after on blocks;
create trigger blocks_after after insert on blocks for each row execute function trg_blocks_after();

-- 'i_blocked', 'blocked_me', 'both' or 'none', for the profile page. Only about the viewer.
create or replace function block_state(other uuid) returns text
language sql stable security definer set search_path = politique, extensions, public as $$
  select case
    when auth.uid() is null or other is null then 'none'
    when exists (select 1 from blocks where blocker_id = auth.uid() and blocked_id = other)
     and exists (select 1 from blocks where blocker_id = other and blocked_id = auth.uid()) then 'both'
    when exists (select 1 from blocks where blocker_id = auth.uid() and blocked_id = other) then 'i_blocked'
    when exists (select 1 from blocks where blocker_id = other and blocked_id = auth.uid()) then 'blocked_me'
    else 'none' end
$$;
revoke execute on function block_state(uuid) from anon;

-- Accounts the viewer may @mention: anyone active who has not blocked them (nor been
-- blocked by them). Followed accounts first, then verified, then by name match.
create or replace function mention_suggestions(q text, lim int default 8) returns setof profiles
language sql stable security definer set search_path = politique, extensions, public as $$
  select p.* from profiles p
  where p.deleted_at is null
    and (p.suspended_until is null or p.suspended_until < now())
    and (q = '' or p.handle::text ilike replace(replace(lower(q), '_', '\_'), '%', '') || '%'
         or unaccent(p.display_name) ilike '%' || unaccent(replace(q, '%', '')) || '%')
    and not exists (select 1 from blocks b where (b.blocker_id = p.id and b.blocked_id = auth.uid())
                                             or (b.blocker_id = auth.uid() and b.blocked_id = p.id))
  order by (exists (select 1 from follows f where f.follower_id = auth.uid() and f.followee_id = p.id)) desc,
           (p.handle::text ilike lower(q) || '%') desc, p.verified desc, p.followers_count desc
  limit least(greatest(lim, 1), 20)
$$;
revoke execute on function mention_suggestions(text, int) from anon;

-- ---------------------------------------------------------------------------
-- 9. The @politique assistant: one row per summons (server only, no policies)
-- ---------------------------------------------------------------------------
create table if not exists assistant_requests (
  id            uuid primary key default gen_random_uuid(),
  post_id       uuid not null unique references posts(id) on delete cascade,
  requester_id  uuid references profiles(id) on delete set null,
  status        text not null default 'pending' check (status in ('pending', 'answered', 'skipped', 'failed')),
  reply_post_id uuid references posts(id) on delete set null,
  verdict       text,
  detail        text,
  created_at    timestamptz not null default now()
);
create index if not exists assistant_requests_requester on assistant_requests(requester_id, created_at desc);
alter table assistant_requests enable row level security;
revoke all on assistant_requests from anon, authenticated;

grant select on commune_alerts, pharmacies_garde, price_notices, opportunities to anon;
grant select, insert, delete on commune_alerts, opportunities to authenticated;
grant select, insert, update, delete on pharmacies_garde, price_notices to authenticated;
grant select, insert, delete on document_reminders to authenticated;
grant all on commune_alerts, pharmacies_garde, price_notices, opportunities, document_reminders, assistant_requests to service_role;
grant execute on function can_publish_service(), is_commune_official(smallint), block_state(uuid), mention_suggestions(text, int) to authenticated;
grant execute on function send_document_reminders() to service_role;
