"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

const useIsoLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;
import { refreshedQuietly } from "@/lib/fresh-screens";
import { mergeFeed } from "@/lib/merge-feed";
import { tellSeen } from "@/lib/tell-seen";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import type { FeedPost } from "@/lib/types";
import { PostCard } from "./post/post-card";
import { leaving } from "./shell/tabs";
import { useAfterFirstDraw } from "@/lib/use-after-first-draw";
import { useSafeTransition } from "@/lib/safe-transition";

type Props = {
  initial: FeedPost[];
  viewerId: string | null;
  lang: "fr" | "en";
  lowData?: boolean;
  isModerator?: boolean;
  showReason?: boolean;
  showPinned?: boolean;
  empty?: React.ReactNode;
  /** Server action returning the next page given the last item's timestamp. Omit for a fixed list. */
  loadMore?: (before: string, count: number) => Promise<FeedPost[]>;
  /**
   * A name for this feed ("home", "profile:alice"). With one, the pages already loaded and the
   * place in them are kept while the member is away on a post or a profile, so coming back lands
   * where they left instead of at the top of a single page.
   */
  cacheKey?: string;
};

type Kept = { posts: FeedPost[]; done: boolean; scrollY: number; /** The server's first post when they were kept. */ base: string | undefined; at: number };

/**
 * Survives the feed being taken off the screen and put back, which is what going into a post and
 * coming back does. It lives beside the component, not in it, and holds one entry per named feed.
 */
const kept = new Map<string, Kept>();

/** A feed seen again after this long starts over, as X does. */
const LONG_AWAY = 10 * 60_000;

/** More posts than the tallest phone shows at once. */
const FIRST_SCREEN = 5;

const L = {
  fr: { retry: "Réessayer", failed: "Impossible de charger la suite." },
  en: { retry: "Try again", failed: "Could not load more." },
};

export function Feed({ initial, viewerId, lang, lowData, isModerator, showReason, showPinned, empty, loadMore, cacheKey }: Props) {
  const t = dict(lang);
  const l = L[lang];
  // Only the pages belonging to this very answer are worth keeping: anything else means the server
  // has sent a different feed since.
  const restored = useRef<Kept | null>(null);
  const [posts, setPosts] = useState(() => {
    const k = cacheKey ? kept.get(cacheKey) : undefined;
    if (k && k.base && k.base === initial[0]?.id) restored.current = k;
    return restored.current?.posts ?? initial;
  });
  const [done, setDone] = useState(restored.current ? restored.current.done : !loadMore || initial.length < 10);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useSafeTransition();
  const sentinel = useRef<HTMLDivElement>(null);
  const seen = useRef(new Set<string>());

  // What to put back in the cache when this feed leaves the screen, kept up to date without
  // re-running the effect that saves it.
  const live = useRef({ posts, done, base: initial[0]?.id });
  live.current = { posts, done, base: initial[0]?.id };
  // When this list was last drawn afresh rather than caught up.
  const drawnAt = useRef(restored.current?.at ?? Date.now());
  useEffect(() => {
    if (!cacheKey) return;
    return () => {
      // Left by a swipe or a tap on the page's tabs, the place is the one the tabs noted: the page
      // has already moved on to the next tab's by now.
      kept.set(cacheKey, { ...live.current, at: drawnAt.current, scrollY: leaving.y ?? window.scrollY });
    };
  }, [cacheKey]);

  // The posts that fit on the screen first, the rest right behind; all at once when the reader
  // comes back further down.
  const whole = useAfterFirstDraw((restored.current?.scrollY ?? 0) > 0);

  // Before the first paint, so a feed that comes back is never seen at the top and then jump.
  useIsoLayout(() => {
    const y = restored.current?.scrollY ?? 0;
    restored.current = null;
    if (y > 0) window.scrollTo(0, y);
  }, []);

  const fresh = useRef(true);
  useEffect(() => {
    if (fresh.current) {
      fresh.current = false;
      return;
    }
    // The screen catching up by itself (lib/fresh-screens.ts): the reader keeps their place, their
    // pages and the order of the posts. Posts already there take their new counts; newer ones come
    // on top, only if the reader is up there. A list left for long is drawn afresh, from the top.
    const top = window.scrollY < 120;
    if (refreshedQuietly() && !(top && Date.now() - drawnAt.current > LONG_AWAY)) {
      setPosts((cur) => mergeFeed(cur, initial, top));
      return;
    }
    drawnAt.current = Date.now();
    // A new first page from the server: a pull-to-refresh, or another feed. What was kept is stale.
    if (cacheKey) kept.delete(cacheKey);
    setPosts(initial);
    setDone(!loadMore || initial.length < 10);
    setFailed(false);
  }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps

  // Count views once per post per page load, in small batches.
  useEffect(() => {
    const unseen = posts.map((p) => p.id).filter((id) => !seen.current.has(id));
    if (!unseen.length) return;
    unseen.forEach((id) => seen.current.add(id));
    const timer = setTimeout(() => tellSeen({ posts: unseen }), 1500);
    return () => clearTimeout(timer);
  }, [posts]);

  // `retrying` lets the Try again button through: `failed` is still true in this render, and the
  // button's own call would otherwise be turned away by the guard below and do nothing.
  function more(retrying = false) {
    if (!loadMore || pending || done || !posts.length || (failed && !retrying)) return;
    const last = posts[posts.length - 1] as FeedPost & { created_at_sort?: string };
    start(async () => {
      // A page that fails to load is this strip's problem, not the whole screen's: without this the
      // error reached the boundary and took the feed down with it.
      try {
        const next = await loadMore(last.created_at_sort ?? last.created_at, posts.length);
        const known = new Set(posts.map((p) => p.id));
        const add = next.filter((p) => !known.has(p.id));
        if (!add.length) setDone(true);
        setPosts((p) => [...p, ...add]);
      } catch {
        haptic("error");
        setFailed(true);
      }
    });
  }

  useEffect(() => {
    const el = sentinel.current;
    if (!el || done || failed) return;
    // Far enough ahead that the next posts are there before the bottom of the list is.
    const io = new IntersectionObserver((e) => e[0].isIntersecting && more(), { rootMargin: "1200px 0px" });
    io.observe(el);
    return () => io.disconnect();
  });

  if (!posts.length) return <div className="px-6 py-14 text-center text-[15px] text-muted">{empty ?? t.feed.empty}</div>;

  return (
    <div>
      {(whole ? posts : posts.slice(0, FIRST_SCREEN)).map((p) => (
        <PostCard key={p.id} post={p} viewerId={viewerId} lang={lang} lowData={lowData} isModerator={isModerator} showReason={showReason} showPinned={showPinned} />
      ))}
      {pending && (
        <>
          <PostSkeleton />
          <PostSkeleton />
        </>
      )}
      {failed && (
        <div className="flex flex-col items-center gap-2 py-6">
          <p className="text-[14px] text-muted">{l.failed}</p>
          <button type="button" onClick={() => { setFailed(false); more(true); }} className="btn-ghost btn-sm">{l.retry}</button>
        </div>
      )}
      {whole && !done && !failed && !pending && (
        <div ref={sentinel} className="flex justify-center py-6">
          <button type="button" onClick={() => more()} className="btn-ghost btn-sm">{t.feed.loadMore}</button>
        </div>
      )}
    </div>
  );
}

/** The shape of a post while the next page is on its way, so the list grows instead of blinking. */
function PostSkeleton() {
  return (
    <div aria-hidden="true" className="flex gap-3 border-b border-line px-4 py-3">
      <div className="skeleton h-10 w-10 flex-none rounded-full" />
      <div className="min-w-0 flex-1">
        <div className="skeleton h-3.5 w-32 rounded-full" />
        <div className="skeleton mt-2.5 h-3 w-full rounded-full" />
        <div className="skeleton mt-2 h-3 w-4/5 rounded-full" />
        <div className="skeleton mt-3 h-3 w-24 rounded-full" />
      </div>
    </div>
  );
}
