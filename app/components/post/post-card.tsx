"use client";

import Link from "next/link";
import { joinHref } from "@/lib/join";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { deletePost, toggleBookmark, toggleLike, toggleRepost } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { pinPost } from "@/lib/social-actions";
import { formatCount, t as dict, timeAgo } from "@/lib/i18n";
import { social } from "@/lib/i18n-social";
import type { FeedPost } from "@/lib/types";
import { communeLabel } from "@/lib/ci-geo";
import { Avatar } from "../ui/avatar";
import { NameBadge } from "../ui/badge";
import { I } from "../ui/icons";
import { S } from "../ui/icons-social";
import { EditDialog, HistoryDialog } from "./edit-dialog";
import { LinkCard } from "./link-card";
import { MediaGrid } from "./media-grid";
import { PollCard } from "./poll-card";
import { TranslatableText } from "./translatable-text";
import { ReportDialog } from "./report-dialog";
import { Composer } from "../composer";

type Props = {
  post: FeedPost;
  viewerId: string | null;
  lang: "fr" | "en";
  lowData?: boolean;
  /** detail = the main post on its page: bigger text, full date, no link wrapper */
  variant?: "feed" | "detail" | "thread" | "compact";
  showReason?: boolean;
  isModerator?: boolean;
  /** On a profile: show the "pinned" marker above the pinned post. */
  showPinned?: boolean;
};

export function PostCard({ post, viewerId, lang, lowData = false, variant = "feed", showReason = false, isModerator = false, showPinned = false }: Props) {
  const t = dict(lang);
  const s = social(lang);
  const router = useRouter();
  const [liked, setLiked] = useState(post.liked);
  const [likes, setLikes] = useState(post.like_count);
  const [reposted, setReposted] = useState(post.reposted);
  const [reposts, setReposts] = useState(post.repost_count);
  const [bookmarked, setBookmarked] = useState(post.bookmarked);
  const [menu, setMenu] = useState(false);
  const [report, setReport] = useState(false);
  const [quote, setQuote] = useState(false);
  const [replying, setReplying] = useState(false);
  // Replies posted from this card count at once; the server's number takes over on the next refresh.
  const [replyDelta, setReplyDelta] = useState(0);
  useEffect(() => setReplyDelta(0), [post.reply_count]);
  const replies = post.reply_count + replyDelta;
  const [gone, setGone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [body, setBody] = useState({ text: post.text, edited_at: post.edited_at, link: post.link ?? null });
  const [pinned, setPinned] = useState(post.is_pinned);
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState(false);
  const [, start] = useTransition();

  if (gone) return null;
  const canAct = Boolean(viewerId);
  const detail = variant === "detail";
  const href = `/p/${post.id}`;
  const mine = viewerId === post.author_id;
  // Editing stays open for one hour; the database enforces the same window.
  const canEdit = mine && !post.is_hidden && Date.now() - new Date(post.created_at).getTime() < 3600_000;

  function like() {
    if (!canAct) return router.push(joinHref());
    haptic();
    const on = !liked;
    setLiked(on);
    setLikes((n) => n + (on ? 1 : -1));
    start(() => void toggleLike(post.id, on));
  }
  function repost() {
    if (!canAct) return router.push(joinHref());
    haptic();
    const on = !reposted;
    setReposted(on);
    setReposts((n) => n + (on ? 1 : -1));
    start(() => void toggleRepost(post.id, on));
  }
  function bookmark() {
    if (!canAct) return router.push(joinHref());
    haptic();
    const on = !bookmarked;
    setBookmarked(on);
    start(() => void toggleBookmark(post.id, on));
    setMenu(false);
  }
  async function share() {
    const url = `${window.location.origin}${href}`;
    if (navigator.share) {
      try { await navigator.share({ url, text: body.text.slice(0, 120) }); return; } catch { /* cancelled */ }
    }
    await navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  function pin() {
    const on = !pinned;
    setMenu(false);
    setPinned(on);
    start(async () => {
      const r = await pinPost(post.id, on);
      if (!r.ok) setPinned(!on);
      else router.refresh();
    });
  }
  function remove() {
    setMenu(false);
    start(async () => {
      const r = await deletePost(post.id);
      if (r.ok) setGone(true);
    });
  }

  const labelTone = (l: FeedPost["labels"][number]["label"]) =>
    l === "fausse" ? "border-orange/40 bg-orange-soft text-orange" : l === "officiel" ? "border-green/30 bg-green-soft text-green-deep" : "border-line bg-paper text-muted";

  // A plain element, not a component declared in here: a component defined inside PostCard would be a
  // new type on every render, so React would rebuild the whole post (images reloading, videos
  // restarting) each time a like or a menu toggled.
  const content = (
    <>
      {post.reposted_by && (
        <div className="mb-1 flex items-center gap-2 pl-8 text-[13px] font-semibold text-muted">
          <I.repost className="h-4 w-4" />
          {post.reposted_by.display_name} {t.feed.reposted}
        </div>
      )}
      {showPinned && pinned && !post.reposted_by && (
        <div className="mb-1 flex items-center gap-2 pl-8 text-[13px] font-semibold text-muted">
          <S.pushpin className="h-4 w-4" />
          {s.post.pinned}
        </div>
      )}
      {showReason && post.reason === "votre_elu" && (
        <div className="mb-1 flex items-center gap-2 pl-8 text-[13px] font-semibold text-green-deep">
          <I.landmark className="h-4 w-4" />
          {t.feed.yourOfficial}
        </div>
      )}
      <div className="flex gap-3">
        <div className="flex flex-col items-center">
          <Link href={`/u/${post.author.handle}`} className="flex-none" aria-label={post.author.display_name}>
            <Avatar src={post.author.avatar_url} name={post.author.display_name} size={detail ? 44 : 40} />
          </Link>
          {variant === "thread" && <span aria-hidden="true" className="mt-1 w-0.5 flex-1 rounded bg-line" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            {/* One line, like X: the name and handle shrink with an ellipsis, the time always shows. */}
            <div className={`min-w-0 ${detail ? "flex flex-col gap-0.5" : "flex items-center gap-1"} text-[15px] leading-5`}>
              <Link href={`/u/${post.author.handle}`} className={`inline-flex min-w-0 items-center gap-1 font-bold hover:underline ${detail ? "max-w-full" : "max-w-[72%] flex-none"}`}>
                <span className="truncate">{post.author.display_name}</span>
                <NameBadge p={post.author} lang={lang} verifiedTitle={t.profile.verified} />
              </Link>
              <span className="min-w-0 shrink truncate text-muted">@{post.author.handle}</span>
              {!detail && (
                <>
                  <span aria-hidden="true" className="flex-none text-muted">·</span>
                  <Link href={href} className="flex-none text-muted hover:underline" title={new Date(post.created_at).toLocaleString()}>
                    <time dateTime={post.created_at}>{timeAgo(post.created_at, lang)}</time>
                  </Link>
                </>
              )}
              {!detail && body.edited_at && (
                <button type="button" onClick={() => setHistory(true)} className="flex-none text-[13px] text-muted hover:underline">· {s.post.edited}</button>
              )}
            </div>
            <div className="relative flex-none">
              <button type="button" aria-label={t.nav.more} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="tap -mr-3 -mt-2 rounded-full p-3 text-muted hover:bg-paper hover:text-ink active:bg-line/60">
                <I.more className="h-5 w-5" />
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div role="menu" className="fade-in absolute right-0 z-20 mt-1 w-60 overflow-hidden rounded-2xl border border-line/70 bg-card py-1.5 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.06)]">
                    {canAct && (
                      <button role="menuitem" type="button" onClick={bookmark} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-paper active:bg-line/60">
                        <I.bookmark className="h-[18px] w-[18px]" filled={bookmarked} /> {bookmarked ? t.post.unbookmark : t.post.bookmark}
                      </button>
                    )}
                    <button role="menuitem" type="button" onClick={() => { setMenu(false); share(); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-paper active:bg-line/60">
                      <I.share className="h-[18px] w-[18px]" /> {t.post.share}
                    </button>
                    <a role="menuitem" href={`https://wa.me/?text=${encodeURIComponent(body.text.slice(0, 200) + " " + (typeof window !== "undefined" ? window.location.origin : "") + href)}`} target="_blank" rel="noopener noreferrer" className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-paper active:bg-line/60">
                      <I.whatsapp className="h-[18px] w-[18px]" /> {t.post.whatsapp}
                    </a>
                    {canEdit && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setEditing(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-paper active:bg-line/60">
                        <S.pencil className="h-[18px] w-[18px]" /> {s.post.edit}
                      </button>
                    )}
                    {mine && post.kind !== "reply" && (
                      <button role="menuitem" type="button" onClick={pin} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-paper active:bg-line/60">
                        <S.pushpin className="h-[18px] w-[18px]" /> {pinned ? s.post.unpin : s.post.pin}
                      </button>
                    )}
                    {body.edited_at && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setHistory(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-paper active:bg-line/60">
                        <S.clock className="h-[18px] w-[18px]" /> {s.post.history}
                      </button>
                    )}
                    {canAct && viewerId !== post.author_id && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setReport(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold transition-colors hover:bg-paper active:bg-line/60">
                        <I.flag className="h-[18px] w-[18px]" /> {t.post.report}
                      </button>
                    )}
                    {(viewerId === post.author_id || isModerator) && (
                      <button role="menuitem" type="button" onClick={remove} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold text-orange transition-colors hover:bg-paper active:bg-line/60">
                        <I.trash className="h-[18px] w-[18px]" /> {t.post.delete}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {post.kind === "reply" && post.parent_id && variant !== "thread" && !detail && (
            <div className="mt-0.5 text-[13px] text-muted">
              <Link href={`/p/${post.parent_id}`} className="hover:underline">{t.feed.showThread}</Link>
            </div>
          )}

          {post.is_hidden ? (
            <p className="mt-2 rounded-xl border border-line bg-paper px-3 py-2 text-[14px] text-muted">{t.post.hidden}</p>
          ) : (
            <TranslatableText key={body.edited_at ?? "0"} postId={post.id} text={body.text} lang={lang} className={detail ? "mt-3 text-[18px] leading-[1.4]" : "mt-0.5"} />
          )}

          {post.labels.map((l) => (
            <div key={l.id} className={`mt-2 rounded-xl border px-3 py-2 text-[13px] ${labelTone(l.label)}`}>
              <span className="font-bold">{t.post.labels[l.label]}</span>
              {l.note && <span> · {l.note}</span>}
              {l.source_url && (
                <>
                  {" "}
                  <a href={l.source_url} target="_blank" rel="noopener noreferrer nofollow" className="underline">source</a>
                </>
              )}
            </div>
          ))}

          {post.media.length > 0 && !post.is_hidden && <MediaGrid media={post.media} lowData={lowData} compact={variant === "compact"} />}
          {body.link && !post.is_hidden && post.media.length === 0 && !post.poll && !post.quoted && <LinkCard link={body.link} lowData={lowData} />}
          {post.poll && <PollCard poll={post.poll} voted={post.voted} canVote={canAct} t={t.post} lang={lang} />}

          {post.quoted && (
            <Link href={`/p/${post.quoted.id}`} className="tap-row mt-3 block rounded-2xl border border-line p-3" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center gap-1.5 text-[14px]">
                <Avatar src={post.quoted.author.avatar_url} name={post.quoted.author.display_name} size={20} />
                <span className="font-bold">{post.quoted.author.display_name}</span>
                <NameBadge p={post.quoted.author} size={16} lang={lang} />
                <span className="text-muted">@{post.quoted.author.handle} · {timeAgo(post.quoted.created_at, lang)}</span>
              </div>
              <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-[14px] leading-snug">{post.quoted.text}</p>
              {post.quoted.media.length > 0 && <div className="mt-1 text-[13px] text-muted">{post.quoted.media.length} média{post.quoted.media.length > 1 ? "s" : ""}</div>}
            </Link>
          )}

          {post.commune_id && <CommuneTag id={post.commune_id} />}

          {detail && (
            <div className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-line pb-3.5 text-[15px] text-muted">
              <time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "long", timeStyle: "short" })}</time>
              {body.edited_at && (
                <>
                  <span>·</span>
                  <button type="button" onClick={() => setHistory(true)} className="underline decoration-line underline-offset-2 hover:text-ink">{s.post.edited}</button>
                </>
              )}
              <span>·</span>
              <span><b className="text-ink">{formatCount(post.view_count, lang)}</b> {t.post.views}</span>
              <span>·</span>
              <span><b className="text-ink">{formatCount(replies, lang)}</b> {replies === 1 ? t.post.replyOne : t.post.replies.toLowerCase()}</span>
              {reposts > 0 && <><span>·</span><span><b className="text-ink">{formatCount(reposts, lang)}</b> {reposts === 1 ? t.post.repostOne : t.post.repostMany}</span></>}
              {post.quote_count > 0 && <><span>·</span><span><b className="text-ink">{formatCount(post.quote_count, lang)}</b> {post.quote_count === 1 ? t.post.quoteOne : t.post.quoteMany}</span></>}
            </div>
          )}

          <div className={`-ml-2 flex items-center justify-between ${detail ? "mt-1 max-w-md" : "mt-2 max-w-sm"} text-muted`}>
            <button type="button" onClick={() => (canAct ? setReplying((r) => !r) : router.push(joinHref()))} className="tap flex items-center gap-1.5 rounded-full p-2 text-[13px] hover:bg-green-soft hover:text-green-deep active:scale-90 active:bg-green-soft" aria-label={`${t.post.reply} (${replies})`}>
              <I.reply className="h-[18px] w-[18px]" />
              <span>{formatCount(replies, lang)}</span>
            </button>
            <button type="button" onClick={repost} aria-pressed={reposted} className={`tap flex items-center gap-1.5 rounded-full p-2 text-[13px] hover:bg-green-soft hover:text-green-deep active:scale-90 active:bg-green-soft ${reposted ? "text-green-deep" : ""}`} aria-label={reposted ? t.post.unrepost : t.post.repost}>
              <span key={reposted ? "on" : "off"} className={reposted ? "pop" : ""}><I.repost className="h-[18px] w-[18px]" /></span>
              <span>{formatCount(reposts, lang)}</span>
            </button>
            {canAct && (
              <button type="button" onClick={() => setQuote(true)} className="tap flex items-center gap-1.5 rounded-full p-2 text-[13px] hover:bg-green-soft hover:text-green-deep active:scale-90 active:bg-green-soft" aria-label={t.post.quote}>
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M10 7H6.5A1.5 1.5 0 0 0 5 8.5V12h5V7zM10 12c0 3-1.5 5-4.5 5.5" /><path d="M19 7h-3.5A1.5 1.5 0 0 0 14 8.5V12h5V7zM19 12c0 3-1.5 5-4.5 5.5" /></svg>
                <span>{formatCount(post.quote_count, lang)}</span>
              </button>
            )}
            <button type="button" onClick={like} aria-pressed={liked} className={`tap flex items-center gap-1.5 rounded-full p-2 text-[13px] hover:bg-orange-soft hover:text-orange active:scale-90 active:bg-orange-soft ${liked ? "text-orange" : ""}`} aria-label={t.post.like}>
              <span key={liked ? "on" : "off"} className={liked ? "pop" : ""}><I.heart className="h-[18px] w-[18px]" filled={liked} /></span>
              <span>{formatCount(likes, lang)}</span>
            </button>
            {!detail && (
              <span className="flex items-center gap-1.5 p-2 text-[13px]" title={t.post.views}>
                <I.eye className="h-[18px] w-[18px]" />
                {post.view_count > 0 && <span>{formatCount(post.view_count, lang)}</span>}
              </span>
            )}
            <button type="button" onClick={share} className="tap flex items-center gap-1.5 rounded-full p-2 text-[13px] hover:bg-green-soft hover:text-green-deep active:scale-90 active:bg-green-soft" aria-label={t.post.share}>
              <I.share className="h-[18px] w-[18px]" />
              {copied && <span className="text-green-deep">{t.post.copied}</span>}
            </button>
          </div>

          {replying && viewerId && (
            <div className="mt-2 border-t border-line pt-3" onClick={(e) => e.stopPropagation()}>
              <Composer lang={lang} parentId={post.id} replyTo={post.author.handle} autoFocus onPosted={() => { setReplying(false); setReplyDelta((n) => n + 1); router.refresh(); }} compact />
            </div>
          )}
        </div>
      </div>

      {report && <ReportDialog postId={post.id} t={t} onClose={() => setReport(false)} />}
      {editing && <EditDialog postId={post.id} text={body.text} lang={lang} onClose={() => setEditing(false)} onSaved={(p) => { setBody(p); setEditing(false); }} />}
      {history && <HistoryDialog postId={post.id} current={body.text} lang={lang} onClose={() => setHistory(false)} />}
      {quote && viewerId && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => setQuote(false)}>
          <div className="w-full max-w-lg rounded-t-3xl bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:rounded-3xl sm:pb-4" onClick={(e) => e.stopPropagation()}>
            <Composer lang={lang} quotedId={post.id} quotedPreview={{ ...post, text: body.text }} autoFocus onPosted={() => { setQuote(false); router.refresh(); }} />
          </div>
        </div>
      )}
    </>
  );

  if (detail) return <article className="px-4 pt-3">{content}</article>;
  return (
    <article
      className={`relative cursor-pointer px-4 py-3 transition-colors duration-150 hover:bg-paper/60 active:bg-paper ${variant === "thread" ? "" : "border-b border-line"}`}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest("a, button, video, input, textarea, label, [role=dialog]")) return;
        router.push(href);
      }}
    >
      {content}
    </article>
  );
}

function CommuneTag({ id }: { id: number }) {
  const l = communeLabel(id);
  if (!l) return null;
  return (
    <Link href={`/explorer?ville=${id}`} className="mt-2 inline-flex items-center gap-1 text-[13px] text-muted hover:text-green-deep" onClick={(e) => e.stopPropagation()}>
      <I.pin className="h-3.5 w-3.5" /> {l.commune}
    </Link>
  );
}
