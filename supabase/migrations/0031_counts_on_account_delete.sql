-- When a member deletes their account, their posts are removed with it (posts.author_id
-- on delete cascade). The counters were only kept in step for a post that is withdrawn
-- (deleted_at set), so a reply that left with its author's account stayed counted on the post it
-- answered: a post showed "2 replies" with one to read (health check, 2026-12-08). Same for a
-- quote. This trigger takes a removed row off its parent's counts, and the counts that were
-- already off are put right once.
set search_path = politique, public;

create or replace function trg_posts_removed() returns trigger
language plpgsql security definer set search_path = politique, public as $$
begin
  -- A withdrawn post was already taken off its parent's counts when it was withdrawn.
  if old.deleted_at is null then
    if old.parent_id is not null then
      update posts set reply_count = greatest(reply_count - 1, 0) where id = old.parent_id;
    end if;
    if old.quoted_id is not null then
      update posts set quote_count = greatest(quote_count - 1, 0) where id = old.quoted_id;
    end if;
  end if;
  return old;
end $$;
revoke execute on function trg_posts_removed() from public, anon, authenticated;

drop trigger if exists posts_removed on posts;
create trigger posts_removed after delete on posts for each row execute function trg_posts_removed();

-- Put right the counts that are already off (one post on 2026-12-08). Only rows that differ.
update posts p set reply_count = c.n
from (select p2.id, (select count(*) from posts r where r.parent_id = p2.id and r.deleted_at is null)::int n from posts p2) c
where c.id = p.id and p.reply_count <> c.n;
