-- 0020: feed controls, after X's published For You recipe (github.com/xai-org/x-algorithm, Apache-2.0).
--
--   * post_impressions: what each member has already been shown, so "Pour vous" stops repeating itself.
--   * not_interested:   "Pas intéressé par ce post" on any post. Hides it and lowers that author for you.
--   * muted_words:      words and hashtags a member never wants to see in their feeds.
--   * feed_for_you:     rewritten. Same inputs and outputs, new rules (see the comment on it).
--   * my_visibility_report(): the "Sous le capot" page: labels, hidden posts, actions and reports
--     that concern your own account, without ever naming who reported you.
--
-- One deliberate difference from a raw "reports lower a post for everyone" rule: other people's
-- reports and "not interested" never lower a post for you. Only your own signals do. On a
-- political network a group could otherwise bury an opponent by reporting in bulk. Moderators
-- still hide posts that break the rules, as before.
--
-- Safe to run twice.

set search_path = politique, extensions, public;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists post_impressions (
  user_id  uuid not null references profiles(id) on delete cascade,
  post_id  uuid not null references posts(id) on delete cascade,
  seen_at  timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists post_impressions_user_time on post_impressions(user_id, seen_at desc);

create table if not exists not_interested (
  user_id    uuid not null references profiles(id) on delete cascade,
  post_id    uuid not null references posts(id) on delete cascade,
  author_id  uuid not null references profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists not_interested_user_author on not_interested(user_id, author_id, created_at desc);

create table if not exists muted_words (
  user_id    uuid not null references profiles(id) on delete cascade,
  word       text not null check (char_length(word) between 2 and 40),
  created_at timestamptz not null default now(),
  primary key (user_id, word)
);

alter table post_impressions enable row level security;
alter table not_interested enable row level security;
alter table muted_words enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'politique' and policyname = 'post_impressions_own') then
    create policy post_impressions_own on post_impressions for select using (user_id = auth.uid());
    create policy not_interested_own on not_interested for all using (user_id = auth.uid()) with check (user_id = auth.uid());
    create policy muted_words_own on muted_words for all using (user_id = auth.uid()) with check (user_id = auth.uid());
  end if;
end $$;

-- Impressions are only written by record_views (security definer); members can read their own.
grant select on post_impressions to authenticated;
grant select, insert, delete on not_interested, muted_words to authenticated;
grant all on post_impressions, not_interested, muted_words to service_role;

-- A muted word is kept the way it is compared: lower case, no accents, no leading # or @.
create or replace function trg_muted_word() returns trigger
language plpgsql set search_path = politique, extensions, public as $$
begin
  new.word := btrim(regexp_replace(f_unaccent(lower(new.word)), '^[#@]+', ''));
  if char_length(new.word) < 2 then raise exception 'muted_word_too_short' using errcode = 'P0001'; end if;
  if (select count(*) from muted_words where user_id = new.user_id) >= 200 then
    raise exception 'muted_words_limit' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists muted_word_norm on muted_words;
create trigger muted_word_norm before insert on muted_words for each row execute function trg_muted_word();

-- The author is taken from the post, never from the client.
create or replace function trg_not_interested() returns trigger
language plpgsql security definer set search_path = politique, extensions, public as $$
begin
  select author_id into new.author_id from posts where id = new.post_id;
  if new.author_id is null then raise exception 'post_not_found' using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists not_interested_author on not_interested;
create trigger not_interested_author before insert on not_interested for each row execute function trg_not_interested();

-- Whether a text contains one of the caller's muted words, as a whole word.
-- It only ever reads the caller's own list.
create or replace function has_muted_word(txt text) returns boolean
language sql stable security definer set search_path = politique, extensions, public as $$
  select auth.uid() is not null and exists (
    select 1 from muted_words w
    where w.user_id = auth.uid()
      and (' ' || f_unaccent(lower(coalesce(txt, ''))) || ' ')
          ~ ('[^[:alnum:]_]' || regexp_replace(w.word, '([][\\.^$*+?(){}|-])', '\\\1', 'g') || '[^[:alnum:]_]')
  )
$$;

-- ---------------------------------------------------------------------------
-- Views: the public counter as before, plus the viewer's own impressions.
-- A post seen again within 6 hours keeps its first time, so a scrolling session does not reshuffle
-- the pages it is reading. Impressions older than 30 days are dropped as the member reads on.
-- ---------------------------------------------------------------------------
create or replace function record_views(ids uuid[]) returns void
language plpgsql security definer set search_path = politique, extensions, public as $$
declare me uuid := auth.uid();
begin
  ids := ids[1:50];
  update posts set view_count = view_count + 1 where id = any(ids);
  if me is not null then
    insert into post_impressions (user_id, post_id)
    select me, p.id from posts p where p.id = any(ids)
    on conflict (user_id, post_id) do update set seen_at = now()
      where post_impressions.seen_at < now() - interval '6 hours';
    if random() < 0.05 then
      delete from post_impressions where user_id = me and seen_at < now() - interval '30 days';
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- "Pour vous"
--
-- `before` is the moment the member opened the feed. Every page of one session passes the same
-- moment, so the order stays the same from page to page and nothing is shown twice or skipped.
--
-- score = engagement
--       × who it is from      (followed 2.5, one of your elected officials 3, verified 1.4,
--                              mutual follow 1.3, people you often like or answer up to 2.5)
--       × your own negatives  (each "not interested" on this author halves it, down to 0.1;
--                              an author you reported 0.2)
--       × freshness           (1 / (1 + hours)^1.2, as before)
--       × already seen        (seen before this session: 0.15 in the last 3 days, 0.5 before)
--       × new voice           (authors with fewer than 200 views in all, posts under 2 hours: 2.5)
--       × author diversity    (2nd post of the same author in the list 0.6, 3rd 0.36 … floor 0.2)
--
-- Engagement uses X's published ordering of actions: a reply or a quote counts most, then a
-- repost, a save, a like. Removed: posts you marked "not interested", posts with your muted words,
-- authors you block, mute or who block you (as before).
-- ---------------------------------------------------------------------------
create or replace function feed_for_you(lim int default 30, before timestamptz default now(), off int default 0)
returns table (post_id uuid, score double precision, reason text)
language sql stable security definer set search_path = politique, extensions, public as $$
  with me as (select auth.uid() as id),
  mine as (select profile_id from my_officials() where profile_id is not null),
  fol as (select f.followee_id as id from follows f, me where f.follower_id = me.id),
  fans as (select f.follower_id as id from follows f, me where f.followee_id = me.id),
  -- How often you liked, answered or reposted each author in the last 30 days.
  aff as (
    select a.author_id, count(*)::int as n from (
      select p.author_id from likes l join posts p on p.id = l.post_id, me
        where l.user_id = me.id and l.created_at > before - interval '30 days'
      union all
      select p.author_id from reposts r join posts p on p.id = r.post_id, me
        where r.user_id = me.id and r.created_at > before - interval '30 days'
      union all
      select parent.author_id from posts rp join posts parent on parent.id = rp.parent_id, me
        where rp.author_id = me.id and rp.kind = 'reply' and rp.created_at > before - interval '30 days'
    ) a group by a.author_id
  ),
  ni as (
    select n.author_id, count(*)::int as n from not_interested n, me
    where n.user_id = me.id and n.created_at > before - interval '60 days' group by n.author_id
  ),
  reported as (
    select distinct coalesce(r.profile_id, p.author_id) as id
    from reports r left join posts p on p.id = r.post_id, me
    where r.reporter_id = me.id and r.created_at > before - interval '90 days'
  ),
  cand as (
    select p.id, p.author_id, p.created_at, p.text,
      ln(1 + p.like_count + 4 * p.reply_count + 2 * p.repost_count + 4 * p.quote_count + p.bookmark_count) as eng
    from posts p
    where p.kind <> 'reply' and p.deleted_at is null and p.is_hidden = false
      and p.visibility = 'public' and p.created_at < before
      and p.created_at > before - interval '7 days'
      and not exists (select 1 from blocks b, me where (b.blocker_id = me.id and b.blocked_id = p.author_id) or (b.blocked_id = me.id and b.blocker_id = p.author_id))
      and not exists (select 1 from mutes m, me where m.muter_id = me.id and m.muted_id = p.author_id)
      and not exists (select 1 from not_interested n, me where n.user_id = me.id and n.post_id = p.id)
  ),
  kept as (
    select c.* from cand c where not has_muted_word(c.text)
  ),
  -- Total views of each candidate author, for the new-voice boost.
  reach as (
    select p.author_id, sum(p.view_count)::bigint as views
    from posts p where p.author_id in (select distinct author_id from kept) and p.deleted_at is null
    group by p.author_id
  ),
  base as (
    select k.id, k.author_id, k.created_at,
      (k.eng + 0.5)
        * (case when k.author_id in (select id from fol) then 2.5 else 1 end)
        * (case when k.author_id in (select profile_id from mine) then 3 else 1 end)
        * (case when exists (select 1 from profiles pr where pr.id = k.author_id and pr.verified) then 1.4 else 1 end)
        * (case when k.author_id in (select id from fol) and k.author_id in (select id from fans) then 1.3 else 1 end)
        * (1 + 0.15 * least(coalesce((select a.n from aff a where a.author_id = k.author_id), 0), 10))
        * greatest(0.1, power(0.5, coalesce((select n.n from ni n where n.author_id = k.author_id), 0)))
        * (case when k.author_id in (select id from reported) then 0.2 else 1 end)
        * (case
             when exists (select 1 from post_impressions i, me where i.user_id = me.id and i.post_id = k.id and i.seen_at < before and i.seen_at > before - interval '3 days') then 0.15
             when exists (select 1 from post_impressions i, me where i.user_id = me.id and i.post_id = k.id and i.seen_at < before) then 0.5
             else 1 end)
        * (case when coalesce((select r.views from reach r where r.author_id = k.author_id), 0) < 200
                 and k.created_at > before - interval '2 hours' then 2.5 else 1 end)
        / power(1 + extract(epoch from (before - k.created_at)) / 3600.0, 1.2) as s,
      case when k.author_id in (select profile_id from mine) then 'votre_elu'
           when k.author_id in (select id from fol) then 'abonnement'
           when coalesce((select r.views from reach r where r.author_id = k.author_id), 0) < 200
                and k.created_at > before - interval '2 hours' then 'nouvelle_voix'
           else 'tendance' end as reason
    from kept k
  ),
  diverse as (
    select b.*, row_number() over (partition by b.author_id order by b.s desc, b.created_at desc) as nth from base b
  )
  select d.id, d.s * greatest(0.2, power(0.6, d.nth - 1)) as score, d.reason
  from diverse d
  order by score desc, d.created_at desc, d.id
  limit lim offset off
$$;

-- ---------------------------------------------------------------------------
-- "Sous le capot": what limits, if anything, apply to your own account and posts.
-- Never says who reported you or which moderator acted.
-- ---------------------------------------------------------------------------
create or replace function my_visibility_report() returns jsonb
language sql stable security definer set search_path = politique, extensions, public as $$
  with me as (select auth.uid() as id)
  select case when (select id from me) is null then null else jsonb_build_object(
    'suspended_until', (select p.suspended_until from profiles p, me where p.id = me.id and p.suspended_until > now()),
    'verified', (select p.verified from profiles p, me where p.id = me.id),
    'labels', coalesce((
      select jsonb_agg(jsonb_build_object(
        'post_id', l.post_id, 'excerpt', left(p.text, 140), 'label', l.label, 'note', l.note,
        'source_url', l.source_url, 'created_at', l.created_at,
        'by', case when exists (select 1 from profiles m where m.id = l.labeled_by and (m.is_moderator or m.is_admin)) then 'moderation' else 'media' end
      ) order by l.created_at desc)
      from post_labels l join posts p on p.id = l.post_id, me
      where p.author_id = me.id and p.deleted_at is null), '[]'::jsonb),
    'hidden_posts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'post_id', p.id, 'excerpt', left(p.text, 140), 'created_at', p.created_at,
        'reason', (select a.reason from moderation_actions a where a.post_id = p.id and a.action = 'hide_post' order by a.created_at desc limit 1)
      ) order by p.created_at desc)
      from posts p, me where p.author_id = me.id and p.is_hidden and p.deleted_at is null), '[]'::jsonb),
    'actions', coalesce((
      select jsonb_agg(jsonb_build_object('action', a.action, 'reason', a.reason, 'created_at', a.created_at, 'expires_at', a.expires_at) order by a.created_at desc)
      from (select * from moderation_actions a, me where a.target_user_id = me.id and a.action <> 'verify' order by a.created_at desc limit 20) a), '[]'::jsonb),
    'reports_90d', (
      select jsonb_build_object(
        'open', count(*) filter (where r.status in ('open', 'reviewing')),
        'actioned', count(*) filter (where r.status = 'actioned'),
        'dismissed', count(*) filter (where r.status = 'dismissed'))
      from reports r left join posts p on p.id = r.post_id, me
      where (r.profile_id = me.id or p.author_id = me.id) and r.created_at > now() - interval '90 days')
  ) end
$$;

grant execute on function has_muted_word(text), record_views(uuid[]), feed_for_you(int, timestamptz, int), my_visibility_report() to authenticated, service_role;
grant execute on function record_views(uuid[]), feed_for_you(int, timestamptz, int) to anon;
