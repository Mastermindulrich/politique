"use client";

import { messagePreview } from "@/lib/dm-media";
import { t as dict } from "@/lib/i18n";
import type { FeedPost, Message } from "@/lib/types";

/**
 * The message being answered, shown above the answer: a coloured edge, who wrote it, and one line
 * of what it said. Inside a bubble it is a button that takes you to the original; above the
 * message box it is the reminder of what you are answering, with a cross to let it go.
 */
export function Quote({ message, people, viewerId, lang, tone, onTap, onCancel }: {
  message: Message | null;
  people: Map<string, FeedPost["author"]>;
  viewerId: string;
  lang: "fr" | "en";
  /** In a bubble of your own, in someone else's bubble, or above the message box. */
  tone: "mine" | "theirs" | "composer";
  onTap?: () => void;
  onCancel?: () => void;
}) {
  const t = dict(lang).messages;
  const name = !message ? "" : message.sender_id === viewerId ? t.you : people.get(message.sender_id)?.display_name ?? "—";
  // The quoted message has been deleted, or is older than what this screen holds.
  const line = message ? messagePreview(message.text, message.media, lang) || t.sticker : t.originalGone;

  const body = (
    <>
      <span aria-hidden="true" className="w-[3px] flex-none self-stretch rounded-full bg-green" />
      <span className="min-w-0 flex-1 text-left">
        {/* One line each, cut with "…". Not `truncate`: text that may not wrap counts at its full
            length when the bubble works out its width, and a long quote pushed the conversation
            wider than the screen. This wraps (anywhere, even inside a link) and shows one line. */}
        {message && <span className="line-clamp-1 text-[12.5px] font-bold text-green-deep [overflow-wrap:anywhere]">{name}</span>}
        <span className="line-clamp-1 text-[13px] text-muted [overflow-wrap:anywhere]">{line}</span>
      </span>
    </>
  );

  if (tone === "composer") {
    return (
      <div className="glass-thick mb-2 flex items-center gap-2 rounded-2xl px-2.5 py-2">
        <span className="flex min-w-0 flex-1 items-center gap-2">{body}</span>
        <button
          type="button"
          aria-label={t.cancelReply}
          onClick={onCancel}
          className="relative flex h-8 w-8 flex-none items-center justify-center rounded-full text-muted before:absolute before:-inset-1 before:content-[''] hover:bg-line/60 active:scale-90"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onTap}
      // Not a link: it moves the conversation to the quoted message, it does not leave the page.
      className={`mb-1 flex w-full min-w-0 max-w-full items-center gap-2 rounded-[14px] px-2 py-1.5 text-left transition active:scale-[0.98] ${tone === "mine" ? "bg-green-soft" : "bg-line/45"}`}
    >
      {body}
    </button>
  );
}
