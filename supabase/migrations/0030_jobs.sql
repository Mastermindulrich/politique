-- Jobs and exams, done properly (2026-12-07).
--  * Offers carry where they come from (source page, id on the source), the facts people filter on
--    (contract, studies, experience, pay), how to apply, and an open / closed status.
--  * Offers indexed from job boards (external_id set) are refreshed every day and never notify anyone:
--    only offers posted here by verified employers do.
--  * Members report an offer that is closed, a scam or wrong. Three "closed" reports close it,
--    three "scam" reports hide it, until a moderator looks.
--  * Verified employers (the certification badge) can take applications here. Applying needs a phone
--    number confirmed by SMS code, or the badge. The CV goes to a private bucket only the applicant and
--    the employer (through a short signed link made by the server) can read.
--  * Members can save offers.
set search_path = politique, extensions, public;

alter type notification_type add value if not exists 'job_application';
alter type notification_type add value if not exists 'application_update';

-- ---------------------------------------------------------------------------
-- 1. Offers
-- ---------------------------------------------------------------------------
alter table opportunities
  add column if not exists source_url    text check (source_url is null or source_url ~ '^https://'),
  add column if not exists external_id   text check (char_length(external_id) <= 120),
  add column if not exists contract      text check (char_length(contract) <= 80),
  add column if not exists education     text check (char_length(education) <= 120),
  add column if not exists experience    text check (char_length(experience) <= 120),
  add column if not exists salary        text check (char_length(salary) <= 80),
  add column if not exists sector        text check (char_length(sector) <= 120),
  add column if not exists apply_how     text check (char_length(apply_how) <= 800),
  add column if not exists published_on  date,
  add column if not exists last_seen_at  timestamptz,
  add column if not exists status        text not null default 'open' check (status in ('open', 'closed')),
  add column if not exists closed_at     timestamptz,
  add column if not exists closed_reason text check (char_length(closed_reason) <= 200),
  add column if not exists in_app_apply  boolean not null default false,
  add column if not exists applications_count integer not null default 0,
  add column if not exists reports_count integer not null default 0,
  -- Several towns (an Abidjan offer covers its 13 communes). commune_id and areas both null: whole country.
  add column if not exists areas         smallint[];
update opportunities set published_on = created_at::date where published_on is null;
create index if not exists opportunities_areas on opportunities using gin (areas);
create unique index if not exists opportunities_external on opportunities(external_id);
create index if not exists opportunities_open on opportunities(status, published_on desc nulls last, created_at desc);
create index if not exists opportunities_author on opportunities(author_id) where author_id is not null;

-- Counters and imported fields stay out of members' hands (the service role and moderators keep them).
create or replace function trg_opportunities_before() returns trigger language plpgsql set search_path = politique, extensions, public as $$
begin
  -- pg_trigger_depth() > 1: the change comes from our own triggers (a new application, a third report),
  -- which keep the counters and close or hide the offer; a member's own request never gets there.
  if is_untrusted() and not is_moderator() and pg_trigger_depth() < 2 then
    new.is_hidden := coalesce(old.is_hidden, false);
    if tg_op = 'INSERT' then
      new.applications_count := 0; new.reports_count := 0; new.external_id := null; new.last_seen_at := null;
      new.status := 'open'; new.closed_at := null; new.closed_reason := null;
      new.published_on := current_date;
    else
      new.applications_count := old.applications_count; new.reports_count := old.reports_count;
      new.external_id := old.external_id; new.author_id := old.author_id; new.published_on := old.published_on;
    end if;
  end if;
  if tg_op = 'INSERT' and new.published_on is null then new.published_on := current_date; end if;
  if new.status = 'closed' and new.closed_at is null then new.closed_at := now(); end if;
  if new.status = 'open' then new.closed_at := null; new.closed_reason := null; end if;
  return new;
end $$;

-- Only offers posted here by a member notify; offers indexed from job boards never do.
create or replace function trg_opportunities_notify() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  if new.author_id is null or new.external_id is not null or new.is_hidden or new.status <> 'open'
     or (new.deadline is not null and new.deadline < current_date) then return new; end if;
  insert into notifications (user_id, actor_id, type, ref_id)
  select p.id, null, 'opportunity'::notification_type, new.id
  from profiles p left join notification_prefs np on np.user_id = p.id
  where p.deleted_at is null and p.id is distinct from new.author_id
    and (jsonb_typeof(np.options -> 'jobs_kinds') is distinct from 'array' or np.options -> 'jobs_kinds' ? new.kind)
    and ((new.commune_id is null and jb_bool(coalesce(np.options, '{}'::jsonb), 'jobs_national', true))
         or (new.commune_id is not null and new.commune_id = any(member_communes(p.id))))
  limit 200000;
  return new;
exception when others then
  raise warning 'job notifications skipped: %', sqlerrm;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Who may apply: a phone confirmed by SMS code, or the certification badge
-- ---------------------------------------------------------------------------
create or replace function can_apply_jobs() returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select auth.uid() is not null and not is_suspended(auth.uid()) and (
    exists (select 1 from auth.users u where u.id = auth.uid() and u.phone_confirmed_at is not null and coalesce(u.phone, '') <> '')
    or exists (select 1 from profiles p where p.id = auth.uid() and p.verified))
$$;
grant execute on function can_apply_jobs() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Applications
-- ---------------------------------------------------------------------------
create table if not exists opportunity_applications (
  id             uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references opportunities(id) on delete cascade,
  applicant_id   uuid not null references profiles(id) on delete cascade,
  message        text not null default '' check (char_length(message) <= 3000),
  phone          text check (char_length(phone) <= 40),
  cv_path        text check (char_length(cv_path) <= 300),
  cv_name        text check (char_length(cv_name) <= 200),
  status         text not null default 'sent' check (status in ('sent', 'seen', 'shortlisted', 'declined', 'hired')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (opportunity_id, applicant_id)
);
create index if not exists opportunity_applications_mine on opportunity_applications(applicant_id, created_at desc);
create index if not exists opportunity_applications_offer on opportunity_applications(opportunity_id, created_at desc);
alter table opportunity_applications enable row level security;

create or replace function is_opportunity_author(oid uuid) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select exists (select 1 from opportunities o where o.id = oid and o.author_id = auth.uid())
$$;

drop policy if exists opp_app_read on opportunity_applications;
create policy opp_app_read on opportunity_applications for select using (
  applicant_id = (select auth.uid()) or politique.is_opportunity_author(opportunity_id) or (select politique.is_moderator()));
drop policy if exists opp_app_insert on opportunity_applications;
create policy opp_app_insert on opportunity_applications for insert with check (
  applicant_id = (select auth.uid()) and (select politique.can_apply_jobs())
  and exists (select 1 from opportunities o where o.id = opportunity_id and o.in_app_apply and o.status = 'open'
              and not o.is_hidden and o.author_id is distinct from (select auth.uid())
              and (o.deadline is null or o.deadline >= current_date)));
drop policy if exists opp_app_update on opportunity_applications;
create policy opp_app_update on opportunity_applications for update
  using (politique.is_opportunity_author(opportunity_id)) with check (politique.is_opportunity_author(opportunity_id));
drop policy if exists opp_app_delete on opportunity_applications;
create policy opp_app_delete on opportunity_applications for delete using (applicant_id = (select auth.uid()));

-- The employer only moves the status; the applicant's words and file stay as sent.
create or replace function trg_opp_app_before() returns trigger language plpgsql set search_path = politique, extensions, public as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'sent'; new.created_at := now(); new.updated_at := now();
  else
    new.opportunity_id := old.opportunity_id; new.applicant_id := old.applicant_id; new.message := old.message;
    new.phone := old.phone; new.cv_path := old.cv_path; new.cv_name := old.cv_name; new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists opp_app_before on opportunity_applications;
create trigger opp_app_before before insert or update on opportunity_applications for each row execute function trg_opp_app_before();

create or replace function trg_opp_app_after() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare author uuid;
begin
  if tg_op = 'INSERT' then
    update opportunities set applications_count = applications_count + 1 where id = new.opportunity_id returning author_id into author;
    if author is not null then
      insert into notifications (user_id, actor_id, type, ref_id) values (author, new.applicant_id, 'job_application', new.opportunity_id);
    end if;
  elsif tg_op = 'DELETE' then
    update opportunities set applications_count = greatest(applications_count - 1, 0) where id = old.opportunity_id;
    return old;
  elsif new.status is distinct from old.status and new.status in ('shortlisted', 'declined', 'hired') then
    select author_id into author from opportunities where id = new.opportunity_id;
    insert into notifications (user_id, actor_id, type, ref_id) values (new.applicant_id, author, 'application_update', new.opportunity_id);
  end if;
  return new;
exception when others then
  raise warning 'application side effects skipped: %', sqlerrm;
  return coalesce(new, old);
end $$;
drop trigger if exists opp_app_after on opportunity_applications;
create trigger opp_app_after after insert or update or delete on opportunity_applications for each row execute function trg_opp_app_after();

-- ---------------------------------------------------------------------------
-- 4. Reports: closed, scam, wrong
-- ---------------------------------------------------------------------------
create table if not exists opportunity_reports (
  opportunity_id uuid not null references opportunities(id) on delete cascade,
  user_id        uuid not null references profiles(id) on delete cascade,
  reason         text not null check (reason in ('closed', 'scam', 'wrong')),
  note           text check (char_length(note) <= 500),
  created_at     timestamptz not null default now(),
  primary key (opportunity_id, user_id)
);
create index if not exists opportunity_reports_recent on opportunity_reports(created_at desc);
alter table opportunity_reports enable row level security;
drop policy if exists opp_rep_read on opportunity_reports;
create policy opp_rep_read on opportunity_reports for select using (user_id = (select auth.uid()) or (select politique.is_moderator()));
drop policy if exists opp_rep_insert on opportunity_reports;
create policy opp_rep_insert on opportunity_reports for insert with check (user_id = (select auth.uid()) and not is_suspended((select auth.uid())));
drop policy if exists opp_rep_delete on opportunity_reports;
create policy opp_rep_delete on opportunity_reports for delete using (user_id = (select auth.uid()) or (select politique.is_moderator()));

create or replace function trg_opp_rep_after() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
declare n_closed int; n_scam int;
begin
  select count(*) filter (where reason = 'closed'), count(*) filter (where reason = 'scam')
    into n_closed, n_scam from opportunity_reports where opportunity_id = new.opportunity_id;
  update opportunities set reports_count = (select count(*) from opportunity_reports where opportunity_id = new.opportunity_id),
    status = case when n_closed >= 3 then 'closed' else status end,
    closed_reason = case when n_closed >= 3 and status = 'open' then 'Signalée fermée par plusieurs membres' else closed_reason end,
    is_hidden = is_hidden or n_scam >= 3
  where id = new.opportunity_id;
  return new;
end $$;
drop trigger if exists opp_rep_after on opportunity_reports;
create trigger opp_rep_after after insert on opportunity_reports for each row execute function trg_opp_rep_after();

-- ---------------------------------------------------------------------------
-- 5. Saved offers
-- ---------------------------------------------------------------------------
create table if not exists opportunity_saves (
  user_id        uuid not null references profiles(id) on delete cascade,
  opportunity_id uuid not null references opportunities(id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (user_id, opportunity_id)
);
alter table opportunity_saves enable row level security;
drop policy if exists opp_save_own on opportunity_saves;
create policy opp_save_own on opportunity_saves for all using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on opportunity_applications to authenticated;
grant select, insert, delete on opportunity_reports, opportunity_saves to authenticated;
grant update on opportunities to authenticated;
grant all on opportunity_applications, opportunity_reports, opportunity_saves to service_role;

-- ---------------------------------------------------------------------------
-- 6. CVs: private bucket, folder = the applicant's id. Employers read through a signed link from the server.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('politique-cv', 'politique-cv', false, 5242880, array[
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists politique_cv_read on storage.objects;
drop policy if exists politique_cv_insert on storage.objects;
drop policy if exists politique_cv_delete on storage.objects;
create policy politique_cv_read on storage.objects for select
  using (bucket_id = 'politique-cv' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy politique_cv_insert on storage.objects for insert
  with check (bucket_id = 'politique-cv' and (storage.foldername(name))[1] = (select auth.uid())::text and (select politique.can_apply_jobs()));
create policy politique_cv_delete on storage.objects for delete
  using (bucket_id = 'politique-cv' and (storage.foldername(name))[1] = (select auth.uid())::text);
