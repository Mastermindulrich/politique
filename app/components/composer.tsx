"use client";
/* eslint-disable @next/next/no-img-element */
import { pickNative, stopPreparing, unreadable } from "@/lib/native-media";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createPost } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { previewLink } from "@/lib/social-actions";
import { communes, placeName } from "@/lib/ci-geo";
import { t as dict } from "@/lib/i18n";
import { errorText } from "@/lib/i18n-social";
import { prepareImage } from "@/lib/image-shrink";
import { uploadDisplayCopy } from "@/lib/display-copy";
import { thumbHashOf } from "@/lib/thumbhash";
import { browserClient } from "@/lib/supabase/lazy";
import type { FeedPost, LinkPreview, Media } from "@/lib/types";
import { MentionSuggest, mentionAt } from "./mention-suggest";
import { LinkCard } from "./post/link-card";
import { I } from "./ui/icons";
import { useProtected } from "./shell/protected-flag";
import { useLivesOn } from "./live/lives-flag";
import { REPLY_POLICIES, replyPolicyLabel, type ReplyPolicy } from "@/lib/reply-policy";
import { newSendKey } from "@/lib/send-key";
import { useSafeTransition } from "@/lib/safe-transition";
import { getPostDraft, postDraftKey, setPostDraft, POST_DRAFTS_EVENT, POST_DRAFTS_KEY } from "@/lib/post-drafts";
import { useDraftSaver } from "@/lib/use-draft-saver";
import dynamic from "next/dynamic";

// Opened only once photos are picked: the markup code is not part of the first download.
const PhotoReview = dynamic(() => import("./media/photo-review").then((m) => m.PhotoReview), { ssr: false });

const MAX = 500;
const IMAGE_MAX = 15 * 1024 * 1024;
const VIDEO_MAX = 50 * 1024 * 1024;
const tooHeavy = (video: boolean, lang: string) => (lang === "fr" ? `Fichier trop lourd (max ${video ? "50" : "15"} Mo).` : `File too large (max ${video ? "50" : "15"} MB).`);
const URL_RE = /https?:\/\/[^\s<]+[^\s<.,;:!?)"']/i;

type Props = {
  lang: "fr" | "en";
  parentId?: string;
  replyTo?: string;
  quotedId?: string;
  quotedPreview?: Pick<FeedPost, "text" | "author">;
  autoFocus?: boolean;
  compact?: boolean;
  defaultCommuneId?: number | null;
  onPosted?: (id: string) => void;
  /**
   * CSS selector of an element elsewhere on the page that should hold the "Publier" button, so a
   * parent can put it in a sheet's header where a phone expects it. Without it the button stays
   * at the bottom of the composer, as before.
   */
  actionsSlot?: string;
  /** Called when the member leaves the composer for another screen (the "go live" button). */
  onLeave?: () => void;
  /** Text already written, as when another app shares a link into POLITIQUE (/partager). */
  initialText?: string;
};

export function Composer({ lang, parentId, replyTo, quotedId, quotedPreview, autoFocus, compact, defaultCommuneId = null, onPosted, actionsSlot, onLeave, initialText = "" }: Props) {
  const t = dict(lang);
  const livesOn = useLivesOn();
  const guarded = useProtected();
  const fr = lang === "fr";
  const [sensitive, setSensitive] = useState(false);
  const [text, setText] = useState(initialText.slice(0, 1000));
  const [media, setMedia] = useState<Media[]>([]);
  const [uploading, setUploading] = useState(false);
  // The phone is making a chosen video lighter: how far it is, 0 to 100.
  const [preparing, setPreparing] = useState<number | null>(null);
  const isPreparing = preparing !== null;
  useEffect(() => (isPreparing ? () => void stopPreparing() : undefined), [isPreparing]);
  // Photos just picked: full-screen review and markup (draw, text, crop) before they are attached.
  const [reviewing, setReviewing] = useState<File[] | null>(null);
  // The photos chosen a moment ago, shown from the phone's own copy while they travel.
  const [previews, setPreviews] = useState<{ url: string; video: boolean }[]>([]);
  const [poll, setPoll] = useState<{ options: string[]; days: number } | null>(null);
  const [communeId, setCommuneId] = useState<number | null>(defaultCommuneId);
  const [showPlace, setShowPlace] = useState(false);
  const [replyPolicy, setReplyPolicy] = useState<ReplyPolicy>("everyone");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  // Held from the tap itself: the button only turns off at the next drawing, and a second tap can
  // come before it on a slow phone.
  const sending = useRef(false);
  // The name of the post being sent. Sent again unchanged, because the answer was lost on a weak
  // network, it is the same post for the server (postIdFor); changed, it is a new one.
  const sendKey = useRef<{ of: string; key: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; q: string } | null>(null);
  // The button can be asked to live in a header elsewhere on the page; that element only exists
  // once the page is in the browser.
  const [slot, setSlot] = useState<Element | null>(null);
  useEffect(() => {
    if (!actionsSlot) return;
    setSlot(document.querySelector(actionsSlot));
  }, [actionsSlot]);
  const pickMention = (handle: string) => {
    const el = areaRef.current;
    if (!el || !mention) return;
    const caret = el.selectionStart ?? text.length;
    const next = `${text.slice(0, mention.start)}@${handle} ${text.slice(caret)}`;
    setText(next);
    setMention(null);
    const pos = mention.start + handle.length + 2;
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos); });
  };

  // What was being written here last time comes back (lib/post-drafts.ts), and is kept as it changes.
  const draftKey = postDraftKey(parentId, quotedId);
  const restoredDraft = useRef(false);
  // The words this box last had in common with the draft kept for its place.
  const sharedDraft = useRef("");
  const growToText = () =>
    requestAnimationFrame(() => {
      const el = areaRef.current;
      if (!el) return;
      el.style.height = "auto";
      // A hidden box (the other layout's) measures 0: it keeps its natural height until shown.
      if (el.scrollHeight) el.style.height = Math.min(el.scrollHeight, 320) + "px";
    });
  useEffect(() => {
    const saved = getPostDraft(draftKey);
    sharedDraft.current = saved;
    if (saved) {
      setText((cur) => cur || saved);
      // The box grows to the restored words, as it does while typing.
      growToText();
    }
    restoredDraft.current = true;
  }, [draftKey]);
  // One draft per place, whichever box shows it. A phone has two boxes for a new post: the Publier
  // window and the home page's own box, and they swap when the phone turns sideways (the wider
  // screen gets the computer layout) or a window is resized. A box that is not being typed in
  // follows the kept draft, so the words are in the box the person sees, as on X or WhatsApp where
  // a turned phone keeps the half-written message. Words typed only in this box are never replaced.
  useEffect(() => {
    const follow = () => {
      const saved = getPostDraft(draftKey);
      const el = areaRef.current;
      const typingHere = el !== null && document.activeElement === el;
      const before = sharedDraft.current;
      sharedDraft.current = saved;
      if (typingHere) return;
      setText((cur) => (cur === before || !cur.trim() ? saved.slice(0, 1000) : cur));
      growToText();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === POST_DRAFTS_KEY) follow();
    };
    window.addEventListener(POST_DRAFTS_EVENT, follow);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(POST_DRAFTS_EVENT, follow);
      window.removeEventListener("storage", onStorage);
    };
  }, [draftKey]);
  // Published from another box holding the same draft (the computer's home box and the Publier
  // window): this one empties too, so the same words are not posted twice.
  useEffect(() => {
    const done = (e: Event) => {
      const d = (e as CustomEvent<{ key: string; text: string }>).detail;
      if (d?.key === draftKey) setText((cur) => (cur.trim() === d.text.trim() ? "" : cur));
    };
    window.addEventListener("politique:posted", done);
    return () => window.removeEventListener("politique:posted", done);
  }, [draftKey]);
  // Words typed just before the box closes are written at once rather than lost with the timer.
  const draftSaver = useDraftSaver(draftKey, text, setPostDraft, () => restoredDraft.current, 250);

  // The card for the first link in the text, fetched once the person pauses typing.
  const [link, setLink] = useState<{ preview: LinkPreview; sig: string } | null>(null);
  const [noCard, setNoCard] = useState<string | null>(null);
  const url = !quotedId && !poll && media.length === 0 ? (URL_RE.exec(text)?.[0] ?? null) : null;
  useEffect(() => {
    if (!url || url === noCard) return setLink(null);
    if (link?.preview.url === url) return;
    setLink(null);
    let live = true;
    const timer = setTimeout(() => {
      previewLink(url).then((r) => { if (live) setLink(r); }).catch(() => {});
    }, 700);
    return () => { live = false; clearTimeout(timer); };
  }, [url, noCard]); // eslint-disable-line react-hooks/exhaustive-deps

  const left = MAX - text.length;
  const pollOk = !poll || poll.options.filter((o) => o.trim()).length >= 2;
  const canPost = !pending && !uploading && !isPreparing && left >= 0 && pollOk && (text.trim().length > 0 || media.length > 0);

  /** Photos (not GIFs) open the review screen first; videos and GIFs are attached at once. */
  function pickFiles(files: FileList | File[] | null) {
    if (!files?.length) return;
    const list = Array.from(files).slice(0, 4 - media.length);
    const photos = list.filter((f) => f.type.startsWith("image/") && f.type !== "image/gif");
    if (!photos.length) return void onFiles(list);
    setReviewing(photos);
    const rest = list.filter((f) => !photos.includes(f));
    if (rest.length) void onFiles(rest);
  }

  /**
   * The app's own picker (photos sized on the phone, iPhone videos turned into MP4, hidden data
   * removed); the page's file picker on the website or an older app. Photos then go to the review.
   */
  async function pickMedia() {
    let failed = 0;
    let large = null as "video" | "image" | null;
    const picked = await pickNative({ limit: Math.max(1, 4 - media.length), hd: true, videos: true, max: { video: VIDEO_MAX, image: IMAGE_MAX }, onFailed: (n) => { failed = n; }, onTooLarge: (_, kind) => { large = kind; }, onPreparing: setPreparing });
    if (picked === null) fileRef.current?.click();
    else if (picked.length) pickFiles(picked);
    // After pickFiles, which clears the last message.
    if (large) setError(tooHeavy(large === "video", lang));
    else if (failed) setError(unreadable(failed, lang));
  }

  async function onFiles(files: FileList | File[] | null) {
    if (!files?.length) return;
    setError(null);
    setUploading(true);
    const chosen = Array.from(files).slice(0, 4 - media.length);
    // Waiting on the network before anything appears feels broken; the phone already has the file.
    const shown = chosen.map((f) => ({ url: URL.createObjectURL(f), video: f.type.startsWith("video/") }));
    setPreviews(shown);
    try {
      const supabase = await browserClient();
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) throw new Error("auth");
      const next: Media[] = [];
      for (const original of chosen) {
        const isVideo = original.type.startsWith("video/");
        // Photos go up in their original quality, without their hidden metadata (GPS position).
        const small = isVideo ? null : await prepareImage(original, "post");
        if (!isVideo && !small) {
          setError(lang === "fr" ? "Cette image n'a pas pu être lue. Essayez-en une autre." : "This image could not be read. Try another one.");
          continue;
        }
        const file: Blob = small?.blob ?? original;
        const type = small?.mime ?? original.type;
        if (file.size > (isVideo ? VIDEO_MAX : IMAGE_MAX)) {
          setError(tooHeavy(isVideo, lang));
          continue;
        }
        const ext = small?.ext ?? ((original.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, ""));
        const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error: upErr } = await supabase.storage.from("politique-media").upload(path, file, { contentType: type, cacheControl: "31536000" });
        if (upErr) {
          // The storage service answers in technical English: say it in the member's words.
          console.warn("post-media-upload", upErr.message);
          setError(lang === "fr" ? "L'envoi du fichier a échoué. Vérifiez votre connexion, puis réessayez." : "The upload failed. Check your connection and try again.");
          continue;
        }
        // The light copy the feed shows (the original stays for the photo viewer).
        if (!isVideo) await uploadDisplayCopy(supabase.storage.from("politique-media"), path, file, "post");
        const { data } = supabase.storage.from("politique-media").getPublicUrl(path);
        // The photo's size travels with the post so the feed can hold its space before it loads.
        const size = isVideo ? null : small?.width && small.height ? { width: small.width, height: small.height } : await measure(file);
        // A blurred preview of about 25 bytes that readers see while the photo loads.
        const thumbhash = isVideo ? null : await thumbHashOf(file);
        next.push({ type: isVideo ? "video" : "image", url: data.publicUrl, alt: "", ...(size ?? {}), ...(thumbhash ? { thumbhash } : {}) });
      }
      setMedia((m) => [...m, ...next].slice(0, 4));
      if (next.length) setPoll(null);
    } catch {
      haptic("error");
      setError(t.common.error);
    } finally {
      setUploading(false);
      setPreviews([]);
      shown.forEach((p) => URL.revokeObjectURL(p.url));
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function submit() {
    if (!canPost || sending.current) return;
    sending.current = true;
    setError(null);
    start(async () => {
      const post = {
        text,
        parentId: parentId ?? null,
        quotedId: quotedId ?? null,
        media,
        communeId,
        poll: poll ? { options: poll.options.map((o) => o.trim()).filter(Boolean), days: poll.days } : null,
        link: link && link.preview.url === url ? link : null,
        noLink: Boolean(url && url === noCard),
        replyPolicy: parentId ? undefined : replyPolicy,
        sensitive: sensitive && media.length > 0,
      };
      // The link card may arrive between two tries: it does not make another post.
      const of = JSON.stringify({ ...post, link: null });
      if (sendKey.current?.of !== of) sendKey.current = { of, key: newSendKey() };
      const r = await createPost({ ...post, key: sendKey.current.key }).finally(() => {
        sending.current = false;
      });
      sendKey.current = null; // the server answered: whatever comes next is another post
      if (!r.ok) {
        haptic("error");
        setError(errorText(r.error, lang, t.common.error));
        return;
      }
      setLink(null);
      setNoCard(null);
      draftSaver.discard();
      setPostDraft(draftKey, "");
      window.dispatchEvent(new CustomEvent("politique:posted", { detail: { key: draftKey, text } }));
      setText("");
      setMedia([]);
      setSensitive(false);
      setPoll(null);
      setReplyPolicy("everyone");
      if (areaRef.current) areaRef.current.style.height = "auto";
      onPosted?.(r.data!.id);
    });
  }

  const publish = (
    <button type="button" onClick={submit} disabled={!canPost} className="btn-primary btn-sm h-9 px-4">
      {parentId ? t.composer.reply : t.composer.post}
    </button>
  );

  return (
    // The keyboard keeps the whole box in view, Publier button included (shell/keyboard-aware.tsx).
    <div data-kb-reveal>
      {actionsSlot && slot && createPortal(publish, slot)}
      {replyTo && (
        <div className="mb-1 text-[13px] text-muted">
          {t.feed.replyingTo} <span className="text-green-deep">@{replyTo}</span>
        </div>
      )}
      <label className="sr-only" htmlFor={`composer-${parentId ?? quotedId ?? "new"}`}>
        {parentId ? t.composer.replyPlaceholder : t.composer.placeholder}
      </label>
      <textarea
        id={`composer-${parentId ?? quotedId ?? "new"}`}
        ref={areaRef}
        value={text}
        autoFocus={autoFocus}
        onChange={(e) => {
          setText(e.target.value);
          setMention(mentionAt(e.target.value, e.target.selectionStart ?? e.target.value.length));
          e.target.style.height = "auto";
          e.target.style.height = Math.min(e.target.scrollHeight, 320) + "px";
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit();
        }}
        onBlur={() => setTimeout(() => setMention(null), 150)}
        rows={compact ? 2 : 3}
        placeholder={parentId ? t.composer.replyPlaceholder : t.composer.placeholder}
        className={`w-full resize-none bg-transparent ${compact ? "text-[16px]" : "text-[19px]"} leading-snug text-ink placeholder:text-muted focus:outline-none`}
      />

      <MentionSuggest q={mention?.q ?? null} lang={lang} onPick={pickMention} />

      {quotedPreview && (
        <div className="mb-2 rounded-2xl border border-line p-3 text-[14px]">
          <span className="font-bold">{quotedPreview.author.display_name}</span> <span className="text-muted">@{quotedPreview.author.handle}</span>
          <p className="mt-1 line-clamp-3 whitespace-pre-wrap">{quotedPreview.text}</p>
        </div>
      )}

      {isPreparing && (
        <div className="mb-2 rounded-2xl border border-line bg-paper px-3 py-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[14px] tabular-nums">{t.composer.preparing} {preparing} %</span>
            <button type="button" onClick={() => void stopPreparing()} className="min-h-11 shrink-0 px-2 text-[14px] font-semibold text-green-deep">{t.common.cancel}</button>
          </div>
          <div role="progressbar" aria-label={t.composer.preparing} aria-valuemin={0} aria-valuemax={100} aria-valuenow={preparing} className="mb-1 h-1 overflow-hidden rounded-full bg-line">
            <div className="h-full origin-left bg-green-deep transition-transform duration-300" style={{ transform: `scaleX(${preparing / 100})` }} />
          </div>
        </div>
      )}

      {(media.length > 0 || previews.length > 0) && (
        <ul className={`mb-2 grid gap-2 ${media.length + previews.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
          {media.map((m, i) => (
            <li key={m.url} className="relative overflow-hidden rounded-2xl border border-line bg-paper">
              {m.type === "video" ? <video src={m.url} className="max-h-64 w-full bg-black" controls preload="metadata" /> : <img src={m.url} alt="" className="max-h-64 w-full object-cover" />}
              <button type="button" aria-label={t.composer.remove} onClick={() => setMedia((x) => x.filter((_, j) => j !== i))} className="absolute right-2 top-2 rounded-full bg-black/70 p-1.5 text-white before:absolute before:-inset-2 before:content-['']">
                <I.x className="h-4 w-4" />
              </button>
              {m.type === "image" && (
                <input
                  type="text"
                  value={m.alt ?? ""}
                  maxLength={400}
                  onChange={(e) => setMedia((x) => x.map((y, j) => (j === i ? { ...y, alt: e.target.value } : y)))}
                  placeholder={t.composer.alt}
                  aria-label={t.composer.alt}
                  className="w-full border-t border-line bg-card px-3 py-2 text-[16px] focus:outline-none sm:text-[13px]"
                />
              )}
            </li>
          ))}
          {previews.map((p) => (
            <li key={p.url} className="relative overflow-hidden rounded-2xl border border-line bg-paper">
              {p.video ? <video src={p.url} muted playsInline className="max-h-64 w-full bg-black object-cover" /> : <img src={p.url} alt="" className="max-h-64 w-full object-cover" />}
              <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-[13px] font-semibold text-white">{t.composer.uploading}</span>
            </li>
          ))}
        </ul>
      )}

      {media.length > 0 && (
        // As on X: the author says it first, readers then choose to look, and under-18s never get it.
        <label className="mb-2 flex w-fit max-w-full cursor-pointer items-center gap-2 px-1 py-1 text-[14px] font-semibold text-ink">
          <input type="checkbox" className="h-5 w-5 flex-none accent-[#0A7A4A]" checked={sensitive} onChange={(e) => { haptic("selection"); setSensitive(e.target.checked); }} />
          <span>{fr ? "Contenu sensible (nudité, violence)" : "Sensitive content (nudity, violence)"}</span>
        </label>
      )}
      {link && url && (
        <div className="mb-2">
          <LinkCard link={link.preview} lang={lang} onRemove={() => { setNoCard(url); setLink(null); }} />
        </div>
      )}

      {poll && (
        <div className="mb-2 rounded-2xl border border-line p-3">
          <div className="flex flex-col gap-2">
            {poll.options.map((o, i) => (
              <div key={i} className="flex gap-2">
                <input
                  className="input h-10"
                  value={o}
                  maxLength={40}
                  placeholder={`${t.composer.option} ${i + 1}`}
                  aria-label={`${t.composer.option} ${i + 1}`}
                  onChange={(e) => setPoll((p) => p && { ...p, options: p.options.map((x, j) => (j === i ? e.target.value : x)) })}
                />
                {poll.options.length > 2 && (
                  <button type="button" aria-label={t.composer.remove} className="icon-btn" onClick={() => setPoll((p) => p && { ...p, options: p.options.filter((_, j) => j !== i) })}>
                    <I.x className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            {poll.options.length < 4 ? (
              <button type="button" className="text-action text-[14px]" onClick={() => { haptic("selection"); setPoll((p) => p && { ...p, options: [...p.options, ""] }); }}>
                + {t.composer.option}
              </button>
            ) : <span />}
            <label className="flex items-center gap-2 text-[13px] text-muted">
              {t.composer.pollDays}
              <select className="rounded-lg border border-line bg-card px-2 py-1 text-[16px] text-ink sm:text-[14px]" value={poll.days} onChange={(e) => setPoll((p) => p && { ...p, days: Number(e.target.value) })}>
                {[1, 2, 3, 5, 7].map((d) => (
                  <option key={d} value={d}>{d} {d > 1 ? t.composer.days : t.composer.day}</option>
                ))}
              </select>
            </label>
            <button type="button" className="text-action text-[13px] text-orange" onClick={() => setPoll(null)}>{t.composer.remove}</button>
          </div>
        </div>
      )}

      {showPlace && (
        <label className="mb-2 block">
          <span className="sr-only">{t.composer.location}</span>
          <select className="select h-10" value={communeId ?? ""} onChange={(e) => setCommuneId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t.composer.noLocation}</option>
            {communes.map((c) => (
              <option key={c.id} value={c.id}>{placeName(c.name, lang)}</option>
            ))}
          </select>
        </label>
      )}

      {!parentId && (text.length > 0 || media.length > 0 || replyPolicy !== "everyone") && (
        // Who can reply, as on X: a quiet line above the tools, the whole line is the control.
        <label className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-full px-1 text-[14px] font-semibold text-green-deep">
          <I.globe className="h-4 w-4 flex-none" />
          <span className="sr-only">{lang === "fr" ? "Qui peut répondre" : "Who can reply"}</span>
          <select
            value={replyPolicy}
            onChange={(e) => { haptic("selection"); setReplyPolicy(e.target.value as ReplyPolicy); }}
            className="min-w-0 cursor-pointer appearance-none truncate bg-transparent pr-1 text-[16px] font-semibold text-green-deep focus:outline-none sm:text-[14px]"
          >
            {REPLY_POLICIES.map((p) => (
              <option key={p} value={p}>{replyPolicyLabel(p, lang, "composer")}</option>
            ))}
          </select>
        </label>
      )}

      {guarded && !parentId && (text.length > 0 || media.length > 0) && (
        <p className="mb-2 flex items-center gap-1.5 px-1 text-[13px] text-muted"><I.lock className="h-3.5 w-3.5 flex-none" /> {fr ? "Visible par vos abonnés : vos publications sont protégées." : "Your followers will see this: your posts are protected."}</p>
      )}
      {error && <p role="alert" className="mb-2 text-[13px] font-medium text-orange">{error}</p>}

      <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
        <div className="-ml-1.5 flex items-center gap-0.5 text-green-deep">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" multiple hidden onChange={(e) => { pickFiles(e.target.files); e.target.value = ""; }} />
          {reviewing && (
            <PhotoReview
              files={reviewing}
              lang={lang}
              sendLabel="attach"
              max={Math.max(1, 4 - media.length)}
              onCancel={() => setReviewing(null)}
              onDone={(out) => {
                setReviewing(null);
                void onFiles(out);
              }}
            />
          )}
          <button type="button" aria-label={t.composer.addImage} disabled={media.length >= 4 || Boolean(poll) || uploading || isPreparing} onClick={() => void pickMedia()} className="icon-btn text-green-deep hover:bg-green-soft hover:text-green-deep disabled:opacity-40">
            <I.image className="h-5 w-5" />
          </button>
          {!parentId && !quotedId && (
            <button type="button" aria-label={t.composer.addPoll} aria-pressed={Boolean(poll)} disabled={media.length > 0} onClick={() => { haptic("selection"); setPoll((p) => (p ? null : { options: ["", ""], days: 3 })); }} className="icon-btn text-green-deep hover:bg-green-soft hover:text-green-deep disabled:opacity-40">
              <I.poll className="h-5 w-5" />
            </button>
          )}
          {!parentId && (
            <button type="button" aria-label={t.composer.location} aria-pressed={showPlace} onClick={() => { haptic("selection"); setShowPlace((s) => !s); }} className={`icon-btn text-green-deep hover:bg-green-soft hover:text-green-deep ${communeId ? "bg-green-soft" : ""}`}>
              <I.pin className="h-5 w-5" />
            </button>
          )}
          {!parentId && !quotedId && livesOn && (
            <Link href="/direct/nouveau" onClick={onLeave} aria-label={lang === "fr" ? "Passer en direct" : "Go live"} title={lang === "fr" ? "Passer en direct" : "Go live"} className="icon-btn text-[#e0245e] hover:bg-orange-soft">
              <I.video className="h-5 w-5" />
            </Link>
          )}
          {uploading && <span className="ml-2 text-[13px] text-muted">{t.composer.uploading}</span>}
        </div>
        <div className="flex items-center gap-3">
          {text.length > 0 && (
            <span aria-live="polite" className={`text-[13px] tabular-nums ${left < 0 ? "font-bold text-orange" : left < 40 ? "text-orange" : "text-muted"}`}>
              {left}
            </span>
          )}
          {!actionsSlot && publish}
        </div>
      </div>
    </div>
  );
}

/** Pixel size of a photo as it will display, or null when the browser cannot decode it here. */
async function measure(blob: Blob): Promise<{ width: number; height: number } | null> {
  try {
    const bmp = await createImageBitmap(blob);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return size.width && size.height ? size : null;
  } catch {
    return null;
  }
}
