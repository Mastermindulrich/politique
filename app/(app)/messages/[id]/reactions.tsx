"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ActionSheet, Sheet, type SheetAction } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { t as dict } from "@/lib/i18n";
import type { FeedPost, MessageReaction } from "@/lib/types";
import { EmojiGrid, rememberEmoji } from "./composer-panel";

type Lang = "fr" | "en";
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

/** The reactions under a bubble: each emoji once with its count, the viewer's own outlined in green. */
export function ReactionChips({ items, viewerId, mine, onOpen, lang }: { items: MessageReaction[]; viewerId: string; mine: boolean; onOpen: () => void; lang: Lang }) {
  if (!items.length) return null;
  const t = dict(lang).messages;
  const counts = new Map<string, number>();
  for (const r of items) counts.set(r.emoji, (counts.get(r.emoji) ?? 0) + 1);
  const list = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  const own = items.some((r) => r.user_id === viewerId);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${t.reactions}: ${list.map(([e, n]) => `${e} ${n}`).join(", ")}`}
      // The chip stays small to the eye; the invisible box around it is the 44 px a finger needs.
      className={`react-pop relative z-[1] -mt-2.5 flex items-center gap-0.5 rounded-full border-2 border-bg px-1.5 py-[1px] text-[15px] leading-6 shadow-sm transition before:absolute before:-inset-x-2 before:-inset-y-[9px] before:content-[''] active:scale-95 ${mine ? "mr-2 self-end" : "ml-2 self-start"} ${own ? "bg-green-soft" : "bg-paper"}`}
    >
      {list.slice(0, 3).map(([e]) => <span key={e}>{e}</span>)}
      {items.length > 1 && <span className="ml-0.5 text-[12px] font-semibold text-muted">{items.length}</span>}
    </button>
  );
}

const CopyIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="12" height="12" rx="2.5" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
);
const ReportIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>
);
const ReplyIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M9 7 4 12l5 5" /><path d="M4 12h9a7 7 0 0 1 7 7v1" /></svg>
);
const ForwardIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="m15 7 5 5-5 5" /><path d="M20 12h-9a7 7 0 0 0-7 7v1" /></svg>
);
const EditIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
);
const TrashIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16" /><path d="M10 11v6M14 11v6" /><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" /><path d="M9 7V4h6v3" /></svg>
);
const BlockIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></svg>
);

/**
 * What a long press (phone) or the smiley button (computer) opens on a message: the message itself
 * lifted out of the conversation, the quick reactions above it with "+" for every emoji, and the
 * message's own actions in a sheet underneath. The rest of the chat dims, as on iOS.
 *
 * It is drawn on the page itself, not inside the conversation: on a phone the conversation is a
 * layer of its own (chat-viewport.tsx), and anything inside it, however high its z-index, stays
 * under the action sheet's veil. The emoji bar was under that veil, so every tap on an emoji only
 * closed the menu, and no reaction was ever sent from a phone.
 *
 * The message is named by its id, not by a rectangle measured once: the keyboard closing or the
 * list growing moves the bubble, and a remembered rectangle would leave the bar behind.
 */
export function ReactionMenu({ messageId, mine, current, text, lang, onPick, onClose, onReply, onForward, onEdit, onDelete, onReport, onBlock, onInfo }: {
  messageId: string;
  mine: boolean;
  current: string | null;
  text: string;
  lang: Lang;
  onPick: (emoji: string) => void;
  onClose: () => void;
  /** Answer this message in particular, quoted above the answer. */
  onReply?: () => void;
  /** Send it on to another conversation. */
  onForward?: () => void;
  /** Your own message, in its first 15 minutes: change its text. */
  onEdit?: () => void;
  /** Delete it: for everyone (yours) or for you. */
  onDelete?: () => void;
  /** Someone else's message: report it to the moderators. */
  onReport?: () => void;
  /** Someone else's message in a one-to-one chat: block the sender. */
  onBlock?: () => void;
  /** Your own message: who has read it, who has it, who doesn't yet (WhatsApp's "Info"). */
  onInfo?: () => void;
}) {
  const t = dict(lang).messages;
  const p = dict(lang).profile;
  const common = dict(lang).common;
  const toast = useToast();
  const [more, setMore] = useState(false);
  const [mounted, setMounted] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const lift = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => setMounted(true), []);
  // The finger that held the message down is still lifting when this opens: what it touches on
  // the way up is not a tap outside.
  const opened = useRef(0);
  useEffect(() => {
    opened.current = performance.now();
  }, []);
  const dismiss = useCallback(() => {
    if (performance.now() - opened.current < 350) return;
    onClose();
  }, [onClose]);

  // The bubble is copied into the raised layer, and the original makes way for its copy.
  useEffect(() => {
    if (!mounted) return;
    const target = document.querySelector<HTMLElement>(`[data-mid="${messageId}"]`);
    const box = lift.current;
    if (!target || !box) return;
    const copy = target.cloneNode(true) as HTMLElement;
    copy.removeAttribute("data-mid");
    copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    copy.style.transform = "";
    copy.style.transition = "";
    copy.setAttribute("inert", "");
    box.replaceChildren(copy);
    target.style.visibility = "hidden";
    return () => {
      target.style.visibility = "";
      box.replaceChildren();
    };
  }, [mounted, messageId]);

  /**
   * Where everything goes. On a phone the actions rise from the bottom, so a message low on the
   * screen moves up to stay clear of them, and one too tall to fit is shown a little smaller;
   * the reactions sit just above it. Never off screen.
   */
  const place = useCallback(() => {
    const el = bar.current;
    const box = lift.current;
    const target = document.querySelector<HTMLElement>(`[data-mid="${messageId}"]`);
    if (!el || !target) return;
    const r = target.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    const phone = window.matchMedia("(max-width: 639px)").matches;
    // The top of the action sheet once it has risen (offsetTop ignores its rising animation).
    const panel = phone ? Array.from(document.querySelectorAll<HTMLElement>(".kb-fit > .sheet-rise")).pop() : undefined;
    const floor = panel ? Math.min(vh, panel.offsetTop) - 12 : vh - 12;
    // Clear of the status bar, with the reactions above.
    const roof = 56 + h + 10;
    let scale = 1;
    let top = r.top;
    if (phone) {
      const room = floor - roof;
      if (r.height > room && room > 80) scale = room / r.height;
      const tall = r.height * scale;
      if (top + tall > floor) top = floor - tall;
      if (top < roof) top = roof;
    }
    if (box) {
      box.style.left = `${r.left}px`;
      box.style.top = `${r.top}px`;
      box.style.width = `${r.width}px`;
      box.style.transformOrigin = mine ? "top right" : "top left";
      box.style.transform = `translate3d(0,${top - r.top}px,0) scale(${scale})`;
    }
    const above = top - h - 10;
    const barTop = above > 12 ? above : Math.min(top + r.height * scale + 10, vh - h - 12);
    const left = Math.max(10, Math.min(mine ? r.right - w : r.left, vw - w - 10));
    setPos({ top: barTop, left });
  }, [messageId, mine]);

  useLayoutEffect(place, [place, more, mounted]);
  // The action sheet appears a moment after this layer: place again once it is there.
  useEffect(() => {
    if (!mounted) return;
    const a = requestAnimationFrame(() => requestAnimationFrame(place));
    const b = window.setTimeout(place, 80);
    return () => {
      cancelAnimationFrame(a);
      window.clearTimeout(b);
    };
  }, [mounted, place]);

  // The keyboard sliding away resizes the visible area and moves the bubble with it.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    vv.addEventListener("resize", place);
    vv.addEventListener("scroll", place);
    return () => {
      vv.removeEventListener("resize", place);
      vv.removeEventListener("scroll", place);
    };
  }, [place]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pick = (e: string) => {
    rememberEmoji(e);
    onPick(e);
    onClose();
  };

  const body = text.trim();
  const actions: SheetAction[] = [];
  // Answering comes first: it is what a conversation does most.
  if (onReply) actions.push({ label: t.reply, icon: <ReplyIcon />, onSelect: onReply });
  if (onForward) actions.push({ label: t.forward, icon: <ForwardIcon />, onSelect: onForward });
  if (body) {
    actions.push({
      label: t.copy,
      icon: <CopyIcon />,
      onSelect: () => {
        void navigator.clipboard?.writeText(body).then(() => toast({ text: t.copied })).catch(() => toast({ text: common.error, error: true }));
      },
    });
  }
  if (onInfo) actions.push({ label: lang === "fr" ? "Infos" : "Info", icon: <InfoIcon />, onSelect: onInfo });
  if (onEdit) actions.push({ label: t.edit, icon: <EditIcon />, onSelect: onEdit });
  if (onReport) actions.push({ label: p.report, icon: <ReportIcon />, onSelect: onReport });
  if (onBlock) actions.push({ label: p.block, icon: <BlockIcon />, danger: true, onSelect: onBlock });
  if (onDelete) actions.push({ label: t.delete, icon: <TrashIcon />, danger: true, onSelect: onDelete });

  if (!mounted) return null;
  return (
    <>
      {/* Copy, report, block: the app's own action sheet, so a tap outside and the back gesture close it. */}
      <ActionSheet open={!more && actions.length > 0} onClose={dismiss} actions={actions} cancel={common.cancel} />
      <Sheet open={more} onClose={dismiss} label={t.moreReactions}>
        <div className="px-3 pb-1">
          <EmojiGrid lang={lang} onPick={pick} height={340} />
        </div>
      </Sheet>
      {createPortal(
        // Above the sheets' veil (z-70). Only the reactions take taps: a tap anywhere else reaches
        // the veil, which closes everything.
        <div className="pointer-events-none fixed inset-0 z-[75]" role="dialog" aria-modal="true" aria-label={t.react}>
          {!actions.length && (
            <button type="button" aria-label={t.close} onClick={dismiss} className="react-dim pointer-events-auto absolute inset-0 h-full w-full cursor-default bg-black/25 backdrop-blur-[2px] active:scale-100" />
          )}
          <div ref={lift} aria-hidden="true" className={`react-lift absolute ${more ? "hidden" : ""}`} />
          {!more && (
            <div ref={bar} className="react-bar pointer-events-auto absolute flex flex-col gap-2" style={{ top: pos?.top ?? -999, left: pos?.left ?? 0, alignItems: mine ? "flex-end" : "flex-start" }}>
              <div className="glass-thick glass-float flex items-center gap-0.5 rounded-full p-1">
                {QUICK_REACTIONS.map((e, i) => (
                  <button key={e} type="button" onClick={() => pick(e)} aria-label={e} aria-pressed={current === e} style={{ animationDelay: `${i * 22}ms` }} className={`react-emoji flex h-11 w-11 items-center justify-center rounded-full text-[28px] leading-none transition hover:scale-110 active:scale-90 ${current === e ? "bg-green-soft" : "hover:bg-paper"}`}>
                    {e}
                  </button>
                ))}
                <button type="button" onClick={() => setMore(true)} aria-label={t.moreReactions} className="flex h-11 w-11 items-center justify-center rounded-full bg-paper text-muted transition hover:text-ink active:scale-90">
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                </button>
              </div>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Who reacted with what. The viewer's own row removes it. */
export function ReactionDetails({ items, viewerId, people, lang, onRemove, onClose }: {
  items: MessageReaction[];
  viewerId: string;
  people: Map<string, FeedPost["author"]>;
  lang: Lang;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = dict(lang).messages;
  const sorted = [...items].sort((a, b) => Number(b.user_id === viewerId) - Number(a.user_id === viewerId));
  return (
    <Sheet open onClose={onClose} label={t.reactions}>
      <p className="px-5 pb-2 pt-1 text-[17px] font-bold">{t.reactions} · {items.length}</p>
      <ul className="max-h-[50vh] overflow-y-auto px-2">
        {sorted.map((r) => {
          const me = r.user_id === viewerId;
          const p = people.get(r.user_id);
          const row = (
            <>
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-[15px] font-semibold">{me ? t.you : p?.display_name ?? "—"}</span>
                {me ? <span className="block text-[13px] text-muted">{t.tapToRemove}</span> : p && <span className="block truncate text-[13px] text-muted">@{p.handle}</span>}
              </span>
              <span className="text-[26px] leading-none">{r.emoji}</span>
            </>
          );
          return (
            <li key={r.user_id}>
              {me ? (
                <button type="button" onClick={() => { onRemove(); onClose(); }} className="tap-row flex min-h-[44px] w-full items-center gap-3 rounded-2xl px-3 py-2.5 active:scale-100">{row}</button>
              ) : (
                <div className="flex min-h-[44px] items-center gap-3 px-3 py-2.5">{row}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

function InfoIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="M12 11v5.5" /><path d="M12 7.6v.1" />
    </svg>
  );
}
