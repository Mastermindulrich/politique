"use client";

import { shareLink } from "@/lib/native-media";
import { ContextNoteBox } from "./context-note";
import Link from "next/link";
import { joinHref } from "@/lib/join";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { deletePost, setPostSensitive, toggleBlock, toggleBookmark, toggleLike, toggleRepost } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { postDraftKey, useHasPostDraft } from "@/lib/post-drafts";
import { pinPost } from "@/lib/social-actions";
import { setNotInterested } from "@/lib/feed-control-actions";
import { hideReply, setReplyPolicy } from "@/lib/conversation-actions";
import { REPLY_POLICIES, replyPolicyLabel, type ReplyPolicy } from "@/lib/reply-policy";
import { formatCount, t as dict } from "@/lib/i18n";
import { FullTime, RelTime } from "../ui/rel-time";
import { social } from "@/lib/i18n-social";
import type { FeedPost } from "@/lib/types";
import { communeLabel } from "@/lib/ci-geo";
import { Avatar } from "../ui/avatar";
import { NameBadge } from "../ui/badge";
import { I } from "../ui/icons";
import { LikeBurst, PostIcon } from "./action-icons";
import { RollingCount } from "./rolling-count";
import { S } from "../ui/icons-social";
import { EditDialog, HistoryDialog } from "./edit-dialog";
import { LinkCard } from "./link-card";
import { MediaGrid, SensitiveCover } from "./media-grid";
import { LiveCard } from "../live/live-card";
import { PollCard } from "./poll-card";
import { TranslatableText } from "./translatable-text";
import { ReportDialog } from "./report-dialog";
import { Composer } from "../composer";
import { NoteForm } from "../notes/note-list";
import { LabelForm } from "./label-form";
import { ActionSheet, Sheet, useConfirm, type SheetAction } from "../ui/sheet";
import { useToast } from "../ui/toast";
import { knowPost } from "@/lib/known";
import { useSafeTransition } from "@/lib/safe-transition";
import { corrected, didNow, useServerValue } from "@/lib/server-value";
import { SendToChatSheet } from "../share/send-to-chat";

/** How long after publishing a post can still be edited. */
const EDIT_WINDOW = 5 * 60_000;

/** Words this card needs that are not in the shared dictionaries yet. */
const L = {
  fr: { mark: "Marquer comme contenu sensible", unmark: "Retirer « contenu sensible »", nowSensitive: "Images masquées derrière un avertissement", notSensitive: "Images affichées normalement", protectedPost: "Ce compte protège ses publications : on ne peut ni les citer ni les republier.", followersOnly: "Pour ses abonnés seulement", saved: "Ajouté aux signets", unsaved: "Retiré des signets", see: "Voir", deleteTitle: "Supprimer cette publication ?", deleteBody: "Elle disparaîtra pour tout le monde. C'est définitif.", failed: "Action impossible pour le moment.", notInterested: "Pas intéressé par ce post", dismissed: "Merci. Vous verrez moins de posts comme celui-ci.", undo: "Annuler", newVoice: "Nouvelle voix sur POLITIQUE", whoReplies: "Qui peut répondre", hideReply: "Masquer cette réponse", showReply: "Réafficher cette réponse", replyHidden: "Réponse masquée. Elle reste visible sous « Réponses masquées ».", replyShown: "Réponse réaffichée", policySaved: "Réglage enregistré", addNote: "Proposer une note de contexte", addLabel: "Ajouter une étiquette de vérification", replyDraft: "réponse en brouillon", block: (h: string) => `Bloquer @${h}`, blockTitle: (h: string) => `Bloquer @${h} ?`, blockBody: "Vous ne verrez plus ses publications et ce compte ne pourra plus vous suivre ni vous écrire. Vous pouvez le débloquer dans Paramètres.", blockGo: "Bloquer", blocked: (h: string) => `@${h} est bloqué. Ses publications ne s'affichent plus.` },
  en: { mark: "Mark as sensitive", unmark: "Remove “sensitive” mark", nowSensitive: "Images are now behind a warning", notSensitive: "Images show normally", protectedPost: "This account protects its posts: they can't be quoted or reposted.", followersOnly: "For followers only", saved: "Added to saved", unsaved: "Removed from saved", see: "View", deleteTitle: "Delete this post?", deleteBody: "It will disappear for everyone. This cannot be undone.", failed: "That did not work. Try again.", notInterested: "Not interested in this post", dismissed: "Thanks. You'll see fewer posts like this.", undo: "Undo", newVoice: "New voice on POLITIQUE", whoReplies: "Who can reply", hideReply: "Hide this reply", showReply: "Unhide this reply", replyHidden: "Reply hidden. It stays under “Hidden replies”.", replyShown: "Reply shown again", policySaved: "Setting saved", addNote: "Propose a context note", addLabel: "Add a fact-check label", replyDraft: "unsent reply", block: (h: string) => `Block @${h}`, blockTitle: (h: string) => `Block @${h}?`, blockBody: "You will no longer see their posts, and they cannot follow you or write to you. You can unblock them in Settings.", blockGo: "Block", blocked: (h: string) => `@${h} is blocked. Their posts are hidden.` },
};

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
  /** On a conversation page: who started it, so they can hide replies. */
  rootAuthorId?: string;
  /** On a post's own page: moderators and verified media get "Étiquette de vérification" in ⋯. */
  canLabel?: boolean;
  /** On a post's own page: the viewer already proposed a note here, so ⋯ stops offering it. */
  noteDone?: boolean;
  /** Arrived from "Proposer une note" in a feed (?note=1): open the note sheet at once. */
  startNote?: boolean;
};

export function PostCard({ post, viewerId, lang, lowData = false, variant = "feed", showReason = false, isModerator = false, showPinned = false, rootAuthorId, canLabel = false, noteDone = false, startNote = false }: Props) {
  const t = dict(lang);
  const s = social(lang);
  const router = useRouter();
  // The server's copy of this post, read once per copy: see lib/server-value.ts.
  const sent = useMemo(
    () => ({
      like: corrected(`like:${post.id}`, post.liked, post.like_count),
      repost: corrected(`repost:${post.id}`, post.reposted, post.repost_count),
      saved: corrected(`save:${post.id}`, post.bookmarked).on,
      body: { text: post.text, edited_at: post.edited_at, link: post.link ?? null },
    }),
    [post],
  );
  const [liked, setLiked] = useServerValue(sent.like.on);
  const [likes, setLikes] = useServerValue(sent.like.count);
  const [reposted, setReposted] = useServerValue(sent.repost.on);
  const [reposts, setReposts] = useServerValue(sent.repost.count);
  const [bookmarked, setBookmarked] = useServerValue(sent.saved);
  const [menu, setMenu] = useState(false);
  // On a phone the "…" opens a sheet from the bottom; from a mouse it stays a dropdown.
  const [sheet, setSheet] = useState(false);
  const [report, setReport] = useState(false);
  // The share button of a signed-in member: send in a chat, or share elsewhere (WhatsApp style).
  const [shareMenu, setShareMenu] = useState(false);
  const [toChat, setToChat] = useState(false);
  const [quote, setQuote] = useState(false);
  const [replying, setReplying] = useState(false);
  // Replies posted from this card count at once; the server's number takes over on the next refresh.
  const [replyDelta, setReplyDelta] = useState(0);
  useEffect(() => setReplyDelta(0), [post.reply_count]);
  const replies = post.reply_count + replyDelta;
  // A reply begun here and not sent: the reply button turns green with a dot until it is sent or emptied.
  const replyDraft = useHasPostDraft(postDraftKey(post.id)) && !replying && variant !== "detail";
  // Opening it, or its author, draws at once from what is on screen here (lib/known.ts).
  useEffect(() => {
    if (variant !== "compact") knowPost({ post, viewerId, lang, lowData, isModerator });
  }, [post, viewerId, lang, lowData, isModerator, variant]);
  const [gone, setGone] = useState(false);
  // The last action touched, with a counter: its icon is remounted on every tap so its move replays.
  const [fx, setFx] = useState<{ k: string; n: number } | null>(null);
  const fire = (k: string) => setFx((f) => ({ k, n: (f?.n ?? 0) + 1 }));
  const fxKey = (k: string) => `${k}${fx?.k === k ? fx.n : 0}`;
  const fxClass = (k: string, cls: string) => `flex ${fx?.k === k ? cls : ""}`;
  const [dismissed, setDismissed] = useState(false);
  const [policy, setPolicy] = useServerValue<ReplyPolicy>(post.reply_policy ?? "everyone");
  const [policySheet, setPolicySheet] = useState(false);
  const [tucked, setTucked] = useServerValue(Boolean(post.hidden_by_author));
  const [body, setBody] = useServerValue(sent.body);
  const [pinned, setPinned] = useServerValue(post.is_pinned);
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState(false);
  // On the post's own page, notes and labels open in a sheet from ⋯ instead of sitting on the page.
  const [noteSheet, setNoteSheet] = useState(false);
  const [labelSheet, setLabelSheet] = useState(false);
  useEffect(() => {
    if (startNote && variant === "detail") setNoteSheet(true);
  }, [startNote, variant]);
  const [sensitive, setSensitive] = useState(Boolean(post.sensitive));
  const [, start] = useSafeTransition();
  const w = L[lang];
  const toast = useToast();
  const ask = useConfirm();
  // A press on the card itself tints it, but only once it is clear the finger is not scrolling or
  // aiming at a control: see the pointer handlers below.
  const [pressed, setPressed] = useState(false);
  const pressTimer = useRef(0);
  const pressFrom = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => () => window.clearTimeout(pressTimer.current), []);

  if (gone) return null;
  const canAct = Boolean(viewerId);
  if (dismissed) {
    // In place of the post, a short line with a way back, as on X.
    return (
      <div role="status" className={`flex items-center justify-between gap-3 px-4 py-3.5 text-[14px] text-muted ${variant === "thread" ? "" : "border-b border-line"}`}>
        <span>{L[lang].dismissed}</span>
        <button
          type="button"
          className="btn-ghost btn-sm flex-none"
          onClick={() => {
            haptic();
            setDismissed(false);
            void setNotInterested(post.id, false).catch(() => undefined);
          }}
        >
          {L[lang].undo}
        </button>
      </div>
    );
  }
  const detail = variant === "detail";
  const href = `/p/${post.id}`;
  const mine = viewerId === post.author_id;
  // Editable for 5 minutes after publishing (edit_post, migration 0026). Worked out again each time
  // the menu opens, since opening it renders the card again.
  const canEdit = mine && !post.is_hidden && Date.now() - new Date(post.created_at).getTime() < EDIT_WINDOW;

  function like() {
    if (!canAct) return router.push(joinHref());
    haptic();
    const on = !liked;
    fire("like");
    setLiked(on);
    setLikes((n) => n + (on ? 1 : -1));
    didNow(`like:${post.id}`, on);
    const undo = () => {
      didNow(`like:${post.id}`, !on);
      setLiked(!on);
      setLikes((n) => n + (on ? -1 : 1));
    };
    start(async () => {
      const r = await toggleLike(post.id, on);
      if (!r.ok) {
        undo();
        toast({ text: w.failed, error: true });
      }
    }, undo);
  }
  // Meant for followers only (0036): passing it on is for its author alone, as on X.
  const closed = post.visibility === "followers" && !mine;
  const canMark = post.media.length > 0 && (isModerator || (mine && !post.sensitive_by_staff));
  function markSensitive() {
    setMenu(false);
    const on = !sensitive;
    setSensitive(on);
    start(async () => {
      const r = await setPostSensitive(post.id, on);
      if (!r.ok) {
        setSensitive(!on);
        haptic("error");
        toast({ text: w.failed, error: true });
      } else toast({ text: on ? w.nowSensitive : w.notSensitive });
    }, () => setSensitive(!on));
  }
  function repost() {
    if (!canAct) return router.push(joinHref());
    if (closed && !reposted) return toast({ text: w.protectedPost });
    haptic();
    const on = !reposted;
    fire("repost");
    setReposted(on);
    setReposts((n) => n + (on ? 1 : -1));
    didNow(`repost:${post.id}`, on);
    const undo = () => {
      didNow(`repost:${post.id}`, !on);
      setReposted(!on);
      setReposts((n) => n + (on ? -1 : 1));
    };
    start(async () => {
      const r = await toggleRepost(post.id, on);
      if (!r.ok) {
        undo();
        toast({ text: w.failed, error: true });
      }
    }, undo);
  }
  function bookmark() {
    if (!canAct) return router.push(joinHref());
    haptic();
    const on = !bookmarked;
    setBookmarked(on);
    didNow(`save:${post.id}`, on);
    const undo = () => {
      didNow(`save:${post.id}`, !on);
      setBookmarked(!on);
    };
    start(async () => {
      const r = await toggleBookmark(post.id, on);
      if (!r.ok) {
        undo();
        toast({ text: w.failed, error: true });
      }
    }, undo);
    setMenu(false);
    // The strip says what happened and offers the way to the list, instead of a silent change.
    toast(on ? { text: w.saved, action: { label: w.see, href: "/signets" } } : { text: w.unsaved });
  }
  // Who can reply: the conversation's author changes it; others see a short note and a closed reply button.
  const startsConversation = !post.parent_id;
  const replyAllowed = mine || post.can_reply !== false;
  const canHideReply = Boolean(rootAuthorId && viewerId === rootAuthorId && post.parent_id && !mine);
  function choosePolicy(p: ReplyPolicy) {
    const was = policy;
    setPolicy(p);
    start(async () => {
      const r = await setReplyPolicy(post.id, p);
      if (!r.ok) {
        setPolicy(was);
        haptic("error");
        toast({ text: w.failed, error: true });
      } else toast({ text: w.policySaved });
    }, () => setPolicy(was));
  }
  function toggleTucked() {
    setMenu(false);
    const on = !tucked;
    setTucked(on);
    start(async () => {
      const r = await hideReply(post.id, on, post.root_id);
      if (!r.ok) {
        setTucked(!on);
        haptic("error");
        toast({ text: w.failed, error: true });
      } else {
        toast({ text: on ? w.replyHidden : w.replyShown });
        router.refresh();
      }
    }, () => setTucked(!on));
  }
  // "Pas intéressé": only offered in "Pour vous", on other people's posts.
  // Notes de contexte go on posts that start a conversation, by anyone but their author.
  const canNote = canAct && !mine && post.kind !== "reply" && !post.is_hidden && !noteDone;
  const canLabelHere = canAct && canLabel && variant === "detail";
  // From a feed, "Proposer une note" opens the post's page with the sheet; on that page, the sheet.
  const openNote = () => (variant === "detail" ? setNoteSheet(true) : router.push(`/p/${post.id}?note=1`));
  const canDismiss = canAct && !mine && showReason && variant === "feed";
  function notInterested() {
    setMenu(false);
    haptic();
    setDismissed(true);
    start(async () => {
      const r = await setNotInterested(post.id, true);
      if (!r.ok) {
        setDismissed(false);
        haptic("error");
        toast({ text: w.failed, error: true });
      }
    }, () => setDismissed(false));
  }
  // Blocking from the post itself, as on X: the post goes at once and the feed reloads without them.
  async function blockAuthor() {
    setMenu(false);
    haptic("warning");
    const h = post.author.handle;
    if (!(await ask({ title: w.blockTitle(h), body: w.blockBody, confirm: w.blockGo, cancel: t.common.cancel, danger: true }))) return;
    setGone(true);
    start(async () => {
      const r = await toggleBlock(post.author_id, true);
      if (!r.ok) {
        setGone(false);
        haptic("error");
        toast({ text: w.failed, error: true });
        return;
      }
      toast({ text: w.blocked(h) });
      router.refresh();
    }, () => setGone(false));
  }
  async function share() {
    if (canAct) {
      setShareMenu(true);
      return;
    }
    await shareElsewhere();
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${href}`);
      toast({ text: t.post.copied });
    } catch {
      haptic("error");
      toast({ text: w.failed, error: true });
    }
  }
  async function shareElsewhere() {
    const url = `${window.location.origin}${href}`;
    if ((await shareLink({ url, text: body.text.slice(0, 120) })) !== "none") return;
    try {
      await navigator.clipboard.writeText(url);
      toast({ text: t.post.copied });
    } catch {
      haptic("error");
      toast({ text: w.failed, error: true });
    }
  }
  function pin() {
    const on = !pinned;
    setMenu(false);
    setPinned(on);
    start(async () => {
      const r = await pinPost(post.id, on);
      if (!r.ok) setPinned(!on);
      else router.refresh();
    }, () => setPinned(!on));
  }
  async function remove() {
    setMenu(false);
    haptic("warning");
    // Deleting cannot be undone, so it is asked for first.
    if (!(await ask({ title: w.deleteTitle, body: w.deleteBody, confirm: t.post.delete, cancel: t.common.cancel, danger: true }))) return;
    start(async () => {
      const r = await deletePost(post.id);
      if (r.ok) setGone(true);
      else {
        haptic("error");
        toast({ text: w.failed, error: true });
      }
    });
  }
  function whatsapp() {
    const url = `https://wa.me/?text=${encodeURIComponent(`${body.text.slice(0, 200)} ${window.location.origin}${href}`)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  // The same list of things you can do with a post, shown as a sheet on a phone.
  const menuActions: SheetAction[] = [
    ...(canAct ? [{ label: bookmarked ? t.post.unbookmark : t.post.bookmark, onSelect: bookmark, icon: <I.bookmark className="h-[18px] w-[18px]" filled={bookmarked} /> }] : []),
    ...(canAct ? [{ label: t.post.sendChat, onSelect: () => setToChat(true), icon: <I.send className="h-[18px] w-[18px]" /> }] : []),
    { label: canAct ? t.post.shareVia : t.post.share, onSelect: shareElsewhere, icon: <PostIcon.share className="h-[18px] w-[18px]" /> },
    { label: t.post.whatsapp, onSelect: whatsapp, icon: <I.whatsapp className="h-[18px] w-[18px]" /> },
    ...(canEdit ? [{ label: s.post.edit, onSelect: () => setEditing(true), icon: <S.pencil className="h-[18px] w-[18px]" /> }] : []),
    ...(mine && post.kind !== "reply" ? [{ label: pinned ? s.post.unpin : s.post.pin, onSelect: pin, icon: <S.pushpin className="h-[18px] w-[18px]" /> }] : []),
    ...(body.edited_at ? [{ label: s.post.history, onSelect: () => setHistory(true), icon: <S.clock className="h-[18px] w-[18px]" /> }] : []),
    ...(mine && startsConversation ? [{ label: w.whoReplies, hint: replyPolicyLabel(policy, lang, "menu"), onSelect: () => setPolicySheet(true), icon: <I.reply className="h-[18px] w-[18px]" /> }] : []),
    ...(canHideReply ? [{ label: tucked ? w.showReply : w.hideReply, onSelect: toggleTucked, icon: <I.eye className="h-[18px] w-[18px]" /> }] : []),
    ...(canMark ? [{ label: sensitive ? w.unmark : w.mark, onSelect: markSensitive, icon: <I.eyeOff className="h-[18px] w-[18px]" /> }] : []),
    ...(canDismiss ? [{ label: w.notInterested, onSelect: notInterested, icon: <I.x className="h-[18px] w-[18px]" /> }] : []),
    ...(canNote ? [{ label: w.addNote, onSelect: openNote, icon: <I.people className="h-[18px] w-[18px]" /> }] : []),
    ...(canLabelHere ? [{ label: w.addLabel, onSelect: () => setLabelSheet(true), icon: <I.shield className="h-[18px] w-[18px]" /> }] : []),
    ...(canAct && viewerId !== post.author_id ? [{ label: t.post.report, onSelect: () => setReport(true), icon: <I.flag className="h-[18px] w-[18px]" /> }] : []),
    ...(canAct && viewerId !== post.author_id ? [{ label: w.block(post.author.handle), onSelect: () => void blockAuthor(), danger: true, icon: <I.x className="h-[18px] w-[18px]" /> }] : []),
    ...(viewerId === post.author_id || isModerator ? [{ label: t.post.delete, onSelect: remove, danger: true, icon: <I.trash className="h-[18px] w-[18px]" /> }] : []),
  ];

  const labelTone = (l: FeedPost["labels"][number]["label"]) =>
    l === "fausse" ? "border-orange/40 bg-orange-soft text-orange" : l === "officiel" ? "border-green/30 bg-green-soft text-green-deep" : "border-line bg-paper text-muted";

  // A plain element, not a component declared in here: a component defined inside PostCard would be a
  // new type on every render, so React would rebuild the whole post (images reloading, videos
  // restarting) each time a like or a menu toggled.
  const content = (
    <>
      {post.reposted_by && (
        <div className="mb-1 flex items-center gap-2 pl-8 text-[13px] font-semibold text-muted">
          <PostIcon.repost className="h-4 w-4" />
          {post.reposted_by.display_name} {t.feed.reposted}
        </div>
      )}
      {showPinned && pinned && !post.reposted_by && (
        <div className="mb-1 flex items-center gap-2 pl-8 text-[13px] font-semibold text-muted">
          <S.pushpin className="h-4 w-4" />
          {s.post.pinned}
        </div>
      )}
      {showReason && post.reason === "nouvelle_voix" && !post.reposted_by && (
        <div className="mb-1 flex items-center gap-2 pl-8 text-[13px] font-semibold text-muted">
          <I.sparkle className="h-4 w-4" />
          {w.newVoice}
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
              {/* These sit on one line and are only a few millimetres tall, so each one carries an
                  invisible ring that makes it comfortable to hit. */}
              <Link href={`/u/${post.author.handle}`} className={`relative inline-flex min-w-0 items-center gap-1 font-bold before:absolute before:-inset-x-1 before:-inset-y-3 before:content-[''] hover:underline ${detail ? "max-w-full" : "max-w-[72%] flex-none"}`}>
                <span className="truncate">{post.author.display_name}</span>
                <NameBadge p={post.author} lang={lang} verifiedTitle={t.profile.verified} />
                {post.visibility === "followers" && <span role="img" aria-label={w.followersOnly} title={w.followersOnly} className="flex-none text-muted"><I.lock className="h-3.5 w-3.5" /></span>}
              </Link>
              <Link href={`/u/${post.author.handle}`} className="relative min-w-0 shrink truncate text-muted before:absolute before:-inset-x-1 before:-inset-y-3 before:content-[''] hover:underline">@{post.author.handle}</Link>
              {!detail && (
                <>
                  <span aria-hidden="true" className="flex-none text-muted">·</span>
                  <Link href={href} className="relative flex-none text-muted before:absolute before:-inset-x-1 before:-inset-y-3 before:content-[''] hover:underline">
                    <RelTime iso={post.created_at} lang={lang} />
                  </Link>
                </>
              )}
              {!detail && body.edited_at && (
                <button type="button" onClick={() => setHistory(true)} className="relative flex-none text-[13px] text-muted before:absolute before:-inset-x-1 before:-inset-y-3 before:content-[''] hover:underline">· {s.post.edited}</button>
              )}
            </div>
            <div className="relative flex-none">
              {/* Under the finger the list rises from the bottom of the screen, where the hand is;
                  with a mouse it stays the small menu next to the button. */}
              <button
                type="button"
                aria-label={t.nav.more}
                aria-haspopup="dialog"
                aria-expanded={sheet}
                onClick={() => { haptic("medium"); setSheet(true); }}
                className="icon-btn -mr-1.5 -mt-1 h-11 w-11 sm:hidden"
              >
                <I.more className="h-5 w-5" />
              </button>
              <button type="button" aria-label={t.nav.more} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)} className="tap -mr-3 -mt-2 hidden rounded-full p-3 press text-muted hover:text-ink sm:block">
                <I.more className="h-5 w-5" />
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div role="menu" className="fade-in absolute right-0 z-20 mt-1 hidden w-60 sm:block overflow-hidden glass-thick rounded-[20px] py-1.5">
                    {canAct && (
                      <button role="menuitem" type="button" onClick={bookmark} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.bookmark className="h-[18px] w-[18px]" filled={bookmarked} /> {bookmarked ? t.post.unbookmark : t.post.bookmark}
                      </button>
                    )}
                    {canAct && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setToChat(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.send className="h-[18px] w-[18px]" /> {t.post.sendChat}
                      </button>
                    )}
                    <button role="menuitem" type="button" onClick={() => { setMenu(false); void shareElsewhere(); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                      <PostIcon.share className="h-[18px] w-[18px]" /> {canAct ? t.post.shareVia : t.post.share}
                    </button>
                    <a role="menuitem" href={`https://wa.me/?text=${encodeURIComponent(body.text.slice(0, 200) + " " + (typeof window !== "undefined" ? window.location.origin : "") + href)}`} target="_blank" rel="noopener noreferrer" className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                      <I.whatsapp className="h-[18px] w-[18px]" /> {t.post.whatsapp}
                    </a>
                    {canEdit && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setEditing(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <S.pencil className="h-[18px] w-[18px]" /> {s.post.edit}
                      </button>
                    )}
                    {mine && post.kind !== "reply" && (
                      <button role="menuitem" type="button" onClick={pin} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <S.pushpin className="h-[18px] w-[18px]" /> {pinned ? s.post.unpin : s.post.pin}
                      </button>
                    )}
                    {body.edited_at && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setHistory(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <S.clock className="h-[18px] w-[18px]" /> {s.post.history}
                      </button>
                    )}
                    {mine && startsConversation && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setPolicySheet(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.reply className="h-[18px] w-[18px]" /> {w.whoReplies}
                      </button>
                    )}
                    {canHideReply && (
                      <button role="menuitem" type="button" onClick={toggleTucked} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.eye className="h-[18px] w-[18px]" /> {tucked ? w.showReply : w.hideReply}
                      </button>
                    )}
                    {canMark && (
                      <button role="menuitem" type="button" onClick={markSensitive} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.eyeOff className="h-[18px] w-[18px]" /> {sensitive ? w.unmark : w.mark}
                      </button>
                    )}
                    {canDismiss && (
                      <button role="menuitem" type="button" onClick={notInterested} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.x className="h-[18px] w-[18px]" /> {w.notInterested}
                      </button>
                    )}
                    {canNote && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); openNote(); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.people className="h-[18px] w-[18px]" /> {w.addNote}
                      </button>
                    )}
                    {canLabelHere && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setLabelSheet(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.shield className="h-[18px] w-[18px]" /> {w.addLabel}
                      </button>
                    )}
                    {canAct && viewerId !== post.author_id && (
                      <button role="menuitem" type="button" onClick={() => { setMenu(false); setReport(true); }} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold tap-row">
                        <I.flag className="h-[18px] w-[18px]" /> {t.post.report}
                      </button>
                    )}
                    {canAct && viewerId !== post.author_id && (
                      <button role="menuitem" type="button" onClick={() => void blockAuthor()} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold text-orange tap-row">
                        <I.x className="h-[18px] w-[18px]" /> {w.block(post.author.handle)}
                      </button>
                    )}
                    {(viewerId === post.author_id || isModerator) && (
                      <button role="menuitem" type="button" onClick={remove} className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-semibold text-orange tap-row">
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
            <TranslatableText key={body.edited_at ?? "0"} postId={post.id} text={body.text} entities={body.text === post.text ? post.entities : undefined} lang={lang} className={detail ? "mt-3 text-[18px] leading-[1.4]" : "mt-0.5"} />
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

          {startsConversation && policy !== "everyone" && (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] font-medium text-muted">
              <I.reply className="h-3.5 w-3.5 flex-none" /> {replyPolicyLabel(policy, lang, "note")}
            </p>
          )}

          {post.media.length > 0 && !post.is_hidden && <MediaGrid key={sensitive ? "cover" : "open"} media={post.media} lowData={lowData} compact={variant === "compact"} lang={lang} sensitive={sensitive && !mine} />}
          {post.media_withheld && !post.is_hidden && <SensitiveCover lang={lang} />}
          {body.link && !post.is_hidden && post.media.length === 0 && !post.poll && !post.quoted && !post.live && <LinkCard link={body.link} lowData={lowData} />}
          {post.live && !post.is_hidden && <LiveCard post={{ id: post.id, author: post.author, live: post.live }} lang={lang} />}
          {post.poll && <PollCard poll={post.poll} voted={post.voted} canVote={canAct} t={t.post} lang={lang} />}

          {post.quoted && (
            <Link href={`/p/${post.quoted.id}`} className="press mt-3 block card p-3" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center gap-1.5 text-[14px]">
                <Avatar src={post.quoted.author.avatar_url} name={post.quoted.author.display_name} size={20} />
                <span className="font-bold">{post.quoted.author.display_name}</span>
                <NameBadge p={post.quoted.author} size={16} lang={lang} />
                <span className="text-muted">@{post.quoted.author.handle} · <RelTime iso={post.quoted.created_at} lang={lang} /></span>
              </div>
              <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-[14px] leading-snug">{post.quoted.text}</p>
              {post.quoted.media.length > 0 && <div className="mt-1 text-[13px] text-muted">{post.quoted.media.length} {lang === "fr" ? `média${post.quoted.media.length > 1 ? "s" : ""}` : post.quoted.media.length > 1 ? "items" : "item"}</div>}
            </Link>
          )}

          {post.context_note && <ContextNoteBox note={post.context_note} postId={post.id} lang={lang} rateLink={!detail} />}

          {post.commune_id && <CommuneTag id={post.commune_id} />}

          {detail && (
            <div className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-line pb-3.5 text-[15px] text-muted">
              <FullTime iso={post.created_at} lang={lang} />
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

          {/* Each control is 44 px tall under the finger and reaches a little further still with its
              invisible ring. Only the round icon tints on a press: the row itself holding still is
              what makes a tap on "like" feel like a tap on "like" and not on the whole post.
              The round icons are sized in px, not rem: with the phone's text at 130 % (Android's
              font size, Dynamic Type) on a 360 px screen, rem circles pushed "Share" off the edge.
              On a narrow row (360 px phones, bigger text) the view count, which takes no press,
              gives its place first (globals.css, .post-actions): "Share" always stays on screen. */}
          <div className={`post-actions -ml-2 flex items-center justify-between ${detail ? "mt-1 max-w-md" : "mt-2 max-w-sm"} text-[13px] text-muted`}>
            <button data-row type="button" onClick={() => (!canAct ? router.push(joinHref()) : replyAllowed ? (fire("reply"), setReplying((r) => !r)) : toast({ text: replyPolicyLabel(policy, lang, "note") }))} aria-disabled={canAct && !replyAllowed ? true : undefined} className={`group relative flex min-h-[44px] items-center gap-1 px-1 text-[13px] transition-colors before:absolute before:-inset-1 before:content-[''] hover:text-green-deep ${canAct && !replyAllowed ? "opacity-50" : ""} ${replyDraft ? "text-green-deep" : ""}`} aria-label={`${t.post.reply} (${replies})${replyDraft ? ` · ${w.replyDraft}` : ""}`}>
              <span className="relative flex h-[32px] w-[32px] flex-none items-center justify-center rounded-full transition-colors group-hover:bg-green-soft group-active:bg-green-soft">
                <span key={fxKey("reply")} className={fxClass("reply", "fx-reply")}><PostIcon.reply /></span>
                {replyDraft && <span aria-hidden className="absolute right-[5px] top-[5px] h-[7px] w-[7px] rounded-full bg-green-deep ring-2 ring-bg" />}
              </span>
              <RollingCount value={replies} text={formatCount(replies, lang)} />
            </button>
            <button data-row type="button" onClick={repost} aria-pressed={reposted} className={`group relative flex min-h-[44px] items-center gap-1 px-1 text-[13px] transition-colors before:absolute before:-inset-1 before:content-[''] hover:text-green-deep ${reposted ? "text-green-deep" : ""}`} aria-label={reposted ? t.post.unrepost : t.post.repost}>
              <span className="flex h-[32px] w-[32px] flex-none items-center justify-center rounded-full transition-colors group-hover:bg-green-soft group-active:bg-green-soft">
                <span key={fxKey("repost")} className={fxClass("repost", reposted ? "fx-repost" : "fx-shrink")}><PostIcon.repost on={reposted} /></span>
              </span>
              <RollingCount value={reposts} text={formatCount(reposts, lang)} />
            </button>
            {canAct && (
              <button data-row type="button" aria-disabled={closed || undefined} onClick={() => { if (closed) return toast({ text: w.protectedPost }); haptic("medium"); fire("quote"); setQuote(true); }} className="group relative flex min-h-[44px] items-center gap-1 px-1 text-[13px] transition-colors before:absolute before:-inset-1 before:content-[''] hover:text-green-deep" aria-label={t.post.quote}>
                <span className="flex h-[32px] w-[32px] flex-none items-center justify-center rounded-full transition-colors group-hover:bg-green-soft group-active:bg-green-soft">
                  <span key={fxKey("quote")} className={fxClass("quote", "fx-quote")}><PostIcon.quote /></span>
                </span>
                <span>{formatCount(post.quote_count, lang)}</span>
              </button>
            )}
            <button data-row type="button" onClick={like} aria-pressed={liked} className={`group relative flex min-h-[44px] items-center gap-1 px-1 text-[13px] transition-colors before:absolute before:-inset-1 before:content-[''] hover:text-orange ${liked ? "text-orange" : ""}`} aria-label={t.post.like}>
              <span className="relative flex h-[32px] w-[32px] flex-none items-center justify-center rounded-full transition-colors group-hover:bg-orange-soft group-active:bg-orange-soft">
                <span key={fxKey("like")} className={fxClass("like", liked ? "fx-like" : "fx-shrink")}><PostIcon.like on={liked} /></span>
                {liked && fx?.k === "like" && <LikeBurst key={`burst${fx.n}`} />}
              </span>
              <RollingCount value={likes} text={formatCount(likes, lang)} />
            </button>
            {!detail && (
              /* A count, not a button: nothing happens when it is touched, so it takes no press. */
              <span className="post-views pointer-events-none relative flex min-h-[44px] items-center gap-1 px-1 text-[13px] before:absolute before:-inset-1 before:content-['']" title={t.post.views}>
                <span className="flex h-[32px] w-[32px] flex-none items-center justify-center"><PostIcon.views /></span>
                {post.view_count > 0 && <span className="whitespace-nowrap">{formatCount(post.view_count, lang)}</span>}
              </span>
            )}
            <button data-row type="button" onClick={() => { fire("share"); void share(); }} className="group relative flex min-h-[44px] items-center gap-1 px-1 text-[13px] transition-colors before:absolute before:-inset-1 before:content-[''] hover:text-green-deep" aria-label={t.post.share}>
              <span className="flex h-[32px] w-[32px] flex-none items-center justify-center rounded-full transition-colors group-hover:bg-green-soft group-active:bg-green-soft">
                <span key={fxKey("share")} className={fxClass("share", "fx-share")}><PostIcon.share /></span>
              </span>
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
      {viewerId && (
        <Sheet open={quote} onClose={() => setQuote(false)} label={t.post.quote}>
          <div className="px-4 pb-2 pt-1">
            <Composer lang={lang} quotedId={post.id} quotedPreview={{ ...post, text: body.text }} autoFocus onPosted={() => { setQuote(false); router.refresh(); }} />
          </div>
        </Sheet>
      )}
      <ActionSheet open={sheet} onClose={() => setSheet(false)} actions={menuActions} cancel={t.common.cancel} />
      {canAct && (
        <ActionSheet
          open={shareMenu}
          onClose={() => setShareMenu(false)}
          cancel={t.common.cancel}
          actions={[
            { label: t.post.sendChat, onSelect: () => setToChat(true), icon: <I.send className="h-[18px] w-[18px]" /> },
            { label: t.post.whatsapp, onSelect: whatsapp, icon: <I.whatsapp className="h-[18px] w-[18px]" /> },
            { label: t.post.copyLink, onSelect: () => void copyLink(), icon: <I.clip className="h-[18px] w-[18px]" /> },
            { label: t.post.shareVia, onSelect: () => void shareElsewhere(), icon: <PostIcon.share className="h-[18px] w-[18px]" /> },
          ]}
        />
      )}
      {toChat && (
        <SendToChatSheet
          lang={lang}
          shared={{ text: `${typeof window !== "undefined" ? window.location.origin : "https://www.politique-ci.com"}${href}`, title: `${post.author.display_name} : ${body.text.replace(/\s+/g, " ").slice(0, 80)}` }}
          onClose={() => setToChat(false)}
        />
      )}
      {canNote && variant === "detail" && (
        <Sheet open={noteSheet} onClose={() => setNoteSheet(false)} label={w.addNote}>
          <NoteForm postId={post.id} lang={lang} inSheet onDone={() => setNoteSheet(false)} />
        </Sheet>
      )}
      {canLabelHere && (
        <Sheet open={labelSheet} onClose={() => setLabelSheet(false)} label={w.addLabel}>
          <LabelForm postId={post.id} lang={lang} onDone={() => setLabelSheet(false)} />
        </Sheet>
      )}
      {mine && startsConversation && (
        <ActionSheet
          open={policySheet}
          onClose={() => setPolicySheet(false)}
          cancel={t.common.cancel}
          actions={REPLY_POLICIES.map((p) => ({
            label: replyPolicyLabel(p, lang, "menu"),
            onSelect: () => choosePolicy(p),
            icon: p === policy ? <I.check className="h-[18px] w-[18px]" /> : <span className="h-[18px] w-[18px]" />,
          }))}
        />
      )}
    </>
  );

  if (detail) return <article data-post-id={post.id} className="px-4 pt-3">{content}</article>;

  /**
   * `:active` on the card tinted the whole post the moment a finger landed anywhere on it, even on
   * the like button or at the start of a scroll. The tint now waits a moment, and never arrives at
   * all if the finger was aiming at a control or has started to move.
   */
  const stopPress = () => {
    window.clearTimeout(pressTimer.current);
    pressFrom.current = null;
    setPressed(false);
  };
  return (
    <article
      data-post-id={post.id}
      data-pressed={pressed ? "" : undefined}
      data-press-manual=""
      className={`relative cursor-pointer px-4 py-3 tap-row ${variant === "thread" ? "" : "border-b border-line"} ${variant === "feed" ? "feed-item" : ""}`}
      onPointerDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest("a, button, video, input, textarea, label, [role=dialog]")) return;
        pressFrom.current = { x: e.clientX, y: e.clientY };
        pressTimer.current = window.setTimeout(() => setPressed(true), 80);
      }}
      onPointerMove={(e) => {
        const from = pressFrom.current;
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) stopPress();
      }}
      onPointerUp={stopPress}
      onPointerCancel={stopPress}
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
    <Link href={`/explorer?ville=${id}`} className="relative mt-2 inline-flex items-center gap-1 text-[13px] text-muted before:absolute before:-inset-x-1 before:-inset-y-3 before:content-[''] hover:text-green-deep" onClick={(e) => e.stopPropagation()}>
      <I.pin className="h-3.5 w-3.5" /> {l.commune}
    </Link>
  );
}
