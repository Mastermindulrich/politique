-- 0023: Notes de contexte, after X's Community Notes (github.com/twitter/communitynotes,
-- Apache-2.0). Members propose a short note with a source under a post; other members rate it.
-- A note is shown to everyone only when people who usually disagree with each other both find it
-- helpful ("bridging"). The scoring itself runs in lib/notes-scorer.ts (matrix factorization,
-- same model and thresholds as Community Notes) and writes its results back here.
--
--   * Notes are anonymous: nobody, moderators included, reads who wrote or rated a note through
--     the API. Everything goes through the functions below.
--   * One note per member and post, five new notes a day, none on one's own post.
--   * A member cannot rate their own note, nor notes on their own post.
--   * Writing needs an account at least 7 days old; rating, 3 days. Suspended accounts can do
--     neither.
--
-- Needs 0001. Safe to run twice.

set search_path = politique, extensions, public;

create table if not exists context_notes (
  id              uuid primary key default gen_random_uuid(),
  post_id         uuid not null references posts(id) on delete cascade,
  author_id       uuid not null references profiles(id) on delete cascade,
  classification  text not null check (classification in ('trompeur', 'manque_contexte', 'pas_trompeur')),
  text            text not null check (char_length(btrim(text)) between 10 and 500),
  source_url      text not null check (source_url ~ '^https?://' and char_length(source_url) <= 500),
  status          text not null default 'en_attente' check (status in ('en_attente', 'utile', 'pas_utile')),
  intercept       real,
  factor          real,
  rating_count    int not null default 0,
  scored_at       timestamptz,
  shown_since     timestamptz,
  created_at      timestamptz not null default now(),
  unique (post_id, author_id)
);
create index if not exists context_notes_post on context_notes(post_id);
create index if not exists context_notes_status on context_notes(status, created_at desc);

create table if not exists note_ratings (
  note_id     uuid not null references context_notes(id) on delete cascade,
  rater_id    uuid not null references profiles(id) on delete cascade,
  -- 1 helpful, 0.5 somewhat helpful, 0 not helpful (as Community Notes).
  value       real not null check (value in (0, 0.5, 1)),
  created_at  timestamptz not null default now(),
  primary key (note_id, rater_id)
);
create index if not exists note_ratings_rater on note_ratings(rater_id);

-- When scoring last ran, so a burst of ratings triggers it only once every few minutes.
create table if not exists notes_scoring (
  id      int primary key default 1 check (id = 1),
  ran_at  timestamptz not null default 'epoch'
);
insert into notes_scoring (id) values (1) on conflict do nothing;

alter table context_notes enable row level security;
alter table note_ratings enable row level security;
alter table notes_scoring enable row level security;
-- No policies: only the functions below (and the scorer, with the service role) touch these.
revoke all on context_notes, note_ratings, notes_scoring from anon, authenticated;
grant all on context_notes, note_ratings, notes_scoring to service_role;

-- ---------------------------------------------------------------------------
-- Writing and rating
-- ---------------------------------------------------------------------------
create or replace function write_note(pid uuid, note text, source text, kind text) returns uuid
language plpgsql security definer set search_path = politique, extensions, public as $$
declare
  me uuid := auth.uid();
  p record;
  joined timestamptz;
  new_id uuid;
begin
  if me is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select created_at into joined from profiles where id = me and deleted_at is null;
  if joined is null or is_suspended(me) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if joined > now() - interval '7 days' then raise exception 'notes_too_new' using errcode = '42501'; end if;
  select id, author_id into p from posts where id = pid and deleted_at is null and is_hidden = false;
  if p.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if p.author_id = me then raise exception 'notes_own_post' using errcode = '42501'; end if;
  if (select count(*) from context_notes where author_id = me and created_at > now() - interval '1 day') >= 5 then
    raise exception 'notes_daily_limit' using errcode = '42501';
  end if;
  insert into context_notes (post_id, author_id, classification, text, source_url)
  values (pid, me, kind, btrim(note), btrim(source))
  on conflict (post_id, author_id) do nothing
  returning id into new_id;
  if new_id is null then raise exception 'notes_already' using errcode = '23505'; end if;
  return new_id;
end $$;

create or replace function rate_note(nid uuid, val real) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare
  me uuid := auth.uid();
  n record;
  joined timestamptz;
begin
  if me is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select created_at into joined from profiles where id = me and deleted_at is null;
  if joined is null or is_suspended(me) then raise exception 'not_allowed' using errcode = '42501'; end if;
  if joined > now() - interval '3 days' then raise exception 'notes_too_new' using errcode = '42501'; end if;
  select cn.id, cn.author_id, po.author_id as post_author into n
  from context_notes cn join posts po on po.id = cn.post_id where cn.id = nid;
  if n.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if n.author_id = me or n.post_author = me then raise exception 'notes_cannot_rate' using errcode = '42501'; end if;
  if val is null then
    delete from note_ratings where note_id = nid and rater_id = me;
  else
    insert into note_ratings (note_id, rater_id, value) values (nid, me, val)
    on conflict (note_id, rater_id) do update set value = excluded.value, created_at = now();
  end if;
end $$;

-- The author can withdraw their note while nobody sees it yet.
create or replace function delete_my_note(nid uuid) returns void
language sql security definer set search_path = politique, extensions, public as $$
  delete from context_notes where id = nid and author_id = auth.uid() and status <> 'utile';
$$;

-- ---------------------------------------------------------------------------
-- Reading (never who wrote or rated)
-- ---------------------------------------------------------------------------
-- The note shown under each of these posts, for feeds: only notes rated helpful.
create or replace function shown_notes(ids uuid[]) returns table (post_id uuid, id uuid, classification text, text text, source_url text)
language sql stable security definer set search_path = politique, extensions, public as $$
  select distinct on (cn.post_id) cn.post_id, cn.id, cn.classification, cn.text, cn.source_url
  from context_notes cn
  where cn.post_id = any(ids) and cn.status = 'utile'
  order by cn.post_id, cn.intercept desc nulls last;
$$;

-- All notes on one post, for members signed in (to rate them), with their own part.
create or replace function notes_for_post(pid uuid) returns table (
  id uuid, classification text, text text, source_url text, status text, rating_count int,
  created_at timestamptz, mine boolean, my_rating real, can_rate boolean
)
language sql stable security definer set search_path = politique, extensions, public as $$
  select cn.id, cn.classification, cn.text, cn.source_url, cn.status, cn.rating_count, cn.created_at,
         cn.author_id = auth.uid(),
         (select r.value from note_ratings r where r.note_id = cn.id and r.rater_id = auth.uid()),
         auth.uid() is not null and cn.author_id <> auth.uid() and po.author_id <> auth.uid()
  from context_notes cn join posts po on po.id = cn.post_id
  where cn.post_id = pid
    and (cn.status = 'utile' or auth.uid() is not null)
  order by (cn.status = 'utile') desc, cn.created_at desc;
$$;

-- Notes waiting for ratings, for the "Notes à évaluer" page: newest first, never one's own,
-- never already rated, never on one's own posts.
create or replace function notes_to_rate(lim int default 20) returns table (
  id uuid, post_id uuid, classification text, text text, source_url text, rating_count int, created_at timestamptz
)
language sql stable security definer set search_path = politique, extensions, public as $$
  select cn.id, cn.post_id, cn.classification, cn.text, cn.source_url, cn.rating_count, cn.created_at
  from context_notes cn join posts po on po.id = cn.post_id
  where auth.uid() is not null
    and cn.status = 'en_attente'
    and cn.author_id <> auth.uid() and po.author_id <> auth.uid()
    and po.deleted_at is null and po.is_hidden = false
    and not exists (select 1 from note_ratings r where r.note_id = cn.id and r.rater_id = auth.uid())
  order by cn.rating_count asc, cn.created_at desc
  limit least(greatest(lim, 1), 50);
$$;

-- A member's own notes and how they are doing.
create or replace function my_notes() returns table (id uuid, post_id uuid, classification text, text text, source_url text, status text, rating_count int, created_at timestamptz)
language sql stable security definer set search_path = politique, extensions, public as $$
  select id, post_id, classification, text, source_url, status, rating_count, created_at from context_notes
  where author_id = auth.uid() order by created_at desc limit 50;
$$;

revoke all on function write_note(uuid, text, text, text), rate_note(uuid, real), delete_my_note(uuid),
  shown_notes(uuid[]), notes_for_post(uuid), notes_to_rate(int), my_notes() from public, anon;
grant execute on function write_note(uuid, text, text, text), rate_note(uuid, real), delete_my_note(uuid),
  notes_to_rate(int), my_notes() to authenticated;
grant execute on function shown_notes(uuid[]), notes_for_post(uuid) to anon, authenticated;
