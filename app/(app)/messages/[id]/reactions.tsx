"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
      className={`react-pop relative z-[1] -mt-2.5 flex items-center gap-0.5 rounded-full border-2 border-bg px-1.5 py-[1px] text-[15px] leading-6 shadow-sm transition active:scale-95 ${mine ? "mr-2 self-end" : "ml-2 self-start"} ${own ? "bg-green-soft" : "bg-paper"}`}
    >
      {list.slice(0, 3).map(([e]) => <span key={e}>{e}</span>)}
      {items.length > 1 && <span className="ml-0.5 text-[12px] font-semibold text-muted">{items.length}</span>}
    </button>
  );
}

/**
 * What a long press (phone) or the smiley button (computer) opens on a message: the quick
 * reactions with "+" for every emoji, and Copy for a text. The rest of the chat dims.
 */
/** A row of the action card under the reactions, iOS context-menu style: label left, icon right. */
const item = "flex w-full items-center justify-between gap-6 border-b border-line/60 px-4 py-3 text-left text-[16px] transition-colors last:border-b-0 active:scale-100 active:bg-paper";

export function ReactionMenu({ anchor, mine, current, text, lang, onPick, onClose, onReport, onBlock }: {
  anchor: DOMRect;
  mine: boolean;
  current: string | null;
  text: string;
  lang: Lang;
  onPick: (emoji: string) => void;
  onClose: () => void;
  /** Someone else's message: report it to the moderators. */
  onReport?: () => void;
  /** Someone else's message in a one-to-one chat: block the sender. */
  onBlock?: () => void;
}) {
  const t = dict(lang).messages;
  const p = dict(lang).profile;
  const [more, setMore] = useState(false);
  const [copied, setCopied] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // Above the message, or under it when there is no room; never off screen.
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, vw = window.innerWidth, vh = window.innerHeight;
    const above = anchor.top - h - 10;
    const top = above > 12 ? above : Math.min(anchor.bottom + 10, vh - h - 12);
    const left = Math.max(10, Math.min(mine ? anchor.right - w : anchor.left, vw - w - 10));
    setPos({ top, left });
  }, [anchor, mine, more]);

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

  return (
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label={t.react}>
      <button type="button" aria-label={t.close} onClick={onClose} className="react-dim absolute inset-0 h-full w-full cursor-default bg-black/25 backdrop-blur-[2px] active:scale-100" />
      {!more && (
        <div ref={bar} className="react-bar absolute flex flex-col gap-2" style={{ top: pos?.top ?? -999, left: pos?.left ?? 0, alignItems: mine ? "flex-end" : "flex-start" }}>
          <div className="flex items-center gap-0.5 rounded-full bg-bg p-1 shadow-xl ring-1 ring-line/70">
            {QUICK_REACTIONS.map((e, i) => (
              <button key={e} type="button" onClick={() => pick(e)} aria-label={e} aria-pressed={current === e} style={{ animationDelay: `${i * 22}ms` }} className={`react-emoji flex h-11 w-11 items-center justify-center rounded-full text-[28px] leading-none transition hover:scale-110 active:scale-90 ${current === e ? "bg-green-soft" : "hover:bg-paper"}`}>
                {e}
              </button>
            ))}
            <button type="button" onClick={() => setMore(true)} aria-label={t.moreReactions} className="flex h-11 w-11 items-center justify-center rounded-full bg-paper text-muted transition hover:text-ink active:scale-90">
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            </button>
          </div>
          {(text.trim() || onReport || onBlock) && (
            <div className="min-w-[210px] overflow-hidden rounded-2xl bg-bg shadow-xl ring-1 ring-line/70">
              {text.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(text).then(() => {
                      setCopied(true);
                      window.setTimeout(onClose, 600);
                    }).catch(onClose);
                  }}
                  className={item}
                >
                  {copied ? t.copied : t.copy}
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="12" height="12" rx="2.5" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
                </button>
              )}
              {onReport && (
                <button type="button" onClick={() => { onClose(); onReport(); }} className={item}>
                  {p.report}
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5" /></svg>
                </button>
              )}
              {onBlock && (
                <button type="button" onClick={() => { onClose(); onBlock(); }} className={`${item} text-orange`}>
                  {p.block}
                  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round"><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></svg>
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {more && (
        <div className="dock-sheet absolute inset-x-0 bottom-0 mx-auto w-full max-w-[560px] rounded-t-3xl bg-bg p-3 shadow-2xl ring-1 ring-line/70" style={{ paddingBottom: "max(env(safe-area-inset-bottom), 12px)" }}>
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line" />
          <EmojiGrid lang={lang} onPick={pick} height={340} />
        </div>
      )}
    </div>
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80]" role="dialog" aria-modal="true" aria-label={t.reactions}>
      <button type="button" aria-label={t.close} onClick={onClose} className="react-dim absolute inset-0 h-full w-full cursor-default bg-black/30 active:scale-100" />
      <div className="dock-sheet absolute inset-x-0 bottom-0 mx-auto w-full max-w-[480px] rounded-t-3xl bg-bg px-2 pt-3 shadow-2xl ring-1 ring-line/70 sm:bottom-auto sm:top-1/3 sm:rounded-3xl" style={{ paddingBottom: "max(env(safe-area-inset-bottom), 12px)" }}>
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-line sm:hidden" />
        <p className="px-3 pb-2 text-[17px] font-bold">{t.reactions} · {items.length}</p>
        <ul className="max-h-[50vh] overflow-y-auto">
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
                  <button type="button" onClick={() => { onRemove(); onClose(); }} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-paper active:bg-line/60">{row}</button>
                ) : (
                  <div className="flex items-center gap-3 px-3 py-2.5">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
