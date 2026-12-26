"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { SmartImg } from "@/app/components/ui/smart-img";
import { chatLinkPreview } from "@/lib/share-actions";
import type { LinkPreview } from "@/lib/types";

const URL_RE = /https?:\/\/[^\s<]+[^\s<.,;:!?)"']/i;
const OWN_HOST = /^https?:\/\/(www\.)?politique-ci\.com(\/[^\s]*)?$/i;

// One fetch per link while the page is open, however often the bubble is drawn again.
const cache = new Map<string, Promise<LinkPreview | null>>();
function preview(url: string) {
  let p = cache.get(url);
  if (!p) {
    p = chatLinkPreview(url).catch(() => null);
    cache.set(url, p);
  }
  return p;
}

/**
 * The card under a message that holds a link, as WhatsApp shows one: a shared POLITIQUE post or
 * page with its picture and title (opening in the app), or another site's article. The server
 * reads the page as anybody would (lib/share-actions.ts chatLinkPreview), so a card never shows
 * more of a post than its public page does. Nothing is drawn while it loads or when there is none.
 */
export function ChatLinkCard({ text, mine, lowData = false, onLoaded }: { text: string; mine: boolean; lowData?: boolean; onLoaded?: () => void }) {
  const url = URL_RE.exec(text)?.[0] ?? null;
  const [card, setCard] = useState<LinkPreview | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    void preview(url).then((p) => {
      if (!live || !p) return;
      setCard(p);
      // The list keeps its place at the bottom when the card makes the bubble taller.
      requestAnimationFrame(() => onLoaded?.());
    });
    return () => {
      live = false;
    };
    // onLoaded changes on every render of the list; the card only needs it once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  if (!url || !card) return null;
  const own = OWN_HOST.exec(url);
  const body = (
    <>
      {card.image && !lowData && <SmartImg src={card.image} fallback={null} alt="" loading="lazy" referrerPolicy="no-referrer" className="aspect-[1.91/1] w-full bg-paper object-cover" />}
      <span className="flex flex-col gap-0.5 px-3 py-2">
        <span className="truncate text-[12px] uppercase tracking-wide text-muted">{own ? "POLITIQUE" : card.site}</span>
        <span className="line-clamp-2 text-[14px] font-semibold leading-snug text-ink">{card.title}</span>
        {card.description && <span className="line-clamp-2 text-[13px] leading-snug text-muted">{card.description}</span>}
      </span>
    </>
  );
  const cls = `chat-link-card block w-[260px] max-w-full overflow-hidden rounded-[18px] border border-line bg-card ${mine ? "self-end" : "self-start"}`;
  return own ? (
    <Link href={own[2] || "/"} className={cls}>{body}</Link>
  ) : (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow ugc" className={cls}>{body}</a>
  );
}
