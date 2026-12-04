"use client";

import { useEffect, useRef, useState } from "react";
import { I } from "@/app/components/ui/icons";
import { useOverlayHistory, useScrollLock } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { searchConversation } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import type { FeedPost } from "@/lib/types";

type Hit = { id: string; text: string; created_at: string; sender_id: string };

/** Moves the conversation to one message and makes it blink, the way a search result should. */
export function revealMessage(id: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-mid="${id}"]`);
  if (!el) return false;
  const log = el.closest<HTMLElement>("[data-chat-log]");
  if (log) {
    // Scrolling the list itself, never the page: scrollIntoView moves the whole screen on iPhone.
    const top = el.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop;
    log.scrollTo({ top: Math.max(0, top - log.clientHeight / 3), behavior: "smooth" });
  }
  el.classList.remove("chat-flash");
  // Restart the animation even when the same message is found twice in a row.
  void el.offsetWidth;
  el.classList.add("chat-flash");
  window.setTimeout(() => el.classList.remove("chat-flash"), 1400);
  return true;
}

/**
 * Searching inside one conversation: the button in its header, and the panel it opens. It stands
 * on its own, because a result only has to move the conversation to a message that is already on
 * screen; nothing else about the chat changes.
 */
export function ChatSearch({ conversationId, viewerId, lang, people }: {
  conversationId: string;
  viewerId: string;
  lang: "fr" | "en";
  people: FeedPost["author"][];
}) {
  const t = dict(lang);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const byId = new Map(people.map((p) => [p.id, p]));

  useOverlayHistory(open, () => setOpen(false));
  useScrollLock(open);

  useEffect(() => {
    if (open) requestAnimationFrame(() => field.current?.focus());
  }, [open]);

  // One search a quarter of a second after the typing stops, not one per letter.
  useEffect(() => {
    if (!open) return;
    const query = q.trim();
    if (query.length < 2) {
      setHits(null);
      return;
    }
    setBusy(true);
    const id = window.setTimeout(() => {
      void searchConversation(conversationId, query)
        .then((r) => setHits(r.ok ? r.data!.hits : []))
        .catch(() => setHits([]))
        .finally(() => setBusy(false));
    }, 250);
    return () => {
      window.clearTimeout(id);
      setBusy(false);
    };
  }, [q, open, conversationId]);

  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", year: "numeric" });

  return (
    <>
      <button
        type="button"
        aria-label={t.messages.search}
        title={t.messages.search}
        onClick={() => {
          haptic("light");
          setOpen(true);
        }}
        className="tap relative flex h-9 w-9 flex-none items-center justify-center rounded-full text-green-deep before:absolute before:-inset-1 before:content-[''] hover:bg-green-soft active:scale-90"
      >
        <I.search className="h-[21px] w-[21px]" />
      </button>

      {open && (
        <div className="fade-in fixed inset-0 z-[75] flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={t.messages.search}>
          <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2" style={{ paddingTop: "max(env(safe-area-inset-top), 8px)" }}>
            <button
              type="button"
              aria-label={t.common.back}
              onClick={() => setOpen(false)}
              className="tap flex h-9 w-9 flex-none items-center justify-center rounded-full hover:bg-paper active:bg-line/70"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></svg>
            </button>
            <input
              ref={field}
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t.messages.search}
              aria-label={t.messages.search}
              enterKeyHint="search"
              className="min-h-[44px] min-w-0 flex-1 rounded-full bg-paper px-4 text-[16px] text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-green/40"
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {busy && <p className="px-4 py-6 text-center text-[15px] text-muted">{t.common.loading}</p>}
            {!busy && hits !== null && hits.length === 0 && <p className="px-4 py-10 text-center text-[15px] text-muted">{t.messages.searchNone}</p>}
            {!busy && hits !== null && hits.length > 0 && (
              <ul>
                {hits.map((h) => (
                  <li key={h.id} className="border-b border-line/70">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        // After the panel is gone, so the bubble is on screen when it blinks.
                        window.setTimeout(() => {
                          if (!revealMessage(h.id)) toast({ text: t.messages.searchOlder });
                        }, 60);
                      }}
                      className="tap-row flex w-full flex-col gap-0.5 px-4 py-3 text-left active:scale-100"
                    >
                      <span className="flex items-center gap-2 text-[13px] text-muted">
                        <span className="font-semibold text-ink">{h.sender_id === viewerId ? t.messages.you : byId.get(h.sender_id)?.display_name ?? "—"}</span>
                        · {fmt(h.created_at)}
                      </span>
                      <span className="line-clamp-2 text-[15px] text-ink">{h.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </>
  );
}
