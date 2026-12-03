"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { allDrafts, DRAFTS_EVENT } from "@/lib/dm-drafts";
import { haptic } from "@/lib/haptics";

/** Conversations opened during this visit, so their dot goes at once. */
const SEEN = "dm-seen";

export type Row = {
  id: string;
  href: string;
  title: string;
  preview: string;
  time: string;
  unread: boolean;
  /** Sorted on: the moment of the last message, or 0 for a group with none. */
  at: number;
  avatar: React.ReactNode;
  badge: React.ReactNode;
};

/**
 * The conversations, newest first, with two things the server cannot know: a conversation you
 * have started writing in comes to the top with its draft shown, and a conversation you have just
 * read loses its unread dot at once, without waiting for the server to answer.
 *
 * An unread message takes the line back from the draft. Showing the draft over it hid the fact
 * that someone had written, which is the one thing this list exists to tell you.
 */
export function ConversationList({ rows, lang }: { rows: Row[]; lang: "fr" | "en" }) {
  const [drafts, setDrafts] = useState<Record<string, { text: string; at: number }>>({});

  useEffect(() => {
    const sync = () => setDrafts(allDrafts());
    sync();
    window.addEventListener(DRAFTS_EVENT, sync);
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      window.removeEventListener(DRAFTS_EVENT, sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  // Opening a conversation marks it read here and now. The server is told too, but its answer
  // travels a long way, and the dot should go the instant you tap.
  const [seen, setSeen] = useState<Record<string, number>>({});
  useEffect(() => {
    const load = () => {
      try {
        setSeen(JSON.parse(sessionStorage.getItem(SEEN) || "{}") as Record<string, number>);
      } catch {
        setSeen({});
      }
    };
    load();
    window.addEventListener("pageshow", load);
    return () => window.removeEventListener("pageshow", load);
  }, []);

  const markSeen = (id: string) => {
    setSeen((s) => {
      const next = { ...s, [id]: Date.now() };
      try {
        sessionStorage.setItem(SEEN, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const ordered = [...rows].sort((a, b) => {
    const da = drafts[a.id]?.at ?? 0;
    const db = drafts[b.id]?.at ?? 0;
    if (da || db) return Math.max(db, b.at) - Math.max(da, a.at);
    return b.at - a.at;
  });

  return (
    <ul>
      {ordered.map((c) => {
        const unread = c.unread && !((seen[c.id] ?? 0) > c.at);
        // A message that arrived since wins the line: the draft is still waiting in the
        // conversation, but what is new there is what you need to see from the list.
        const draft = unread ? undefined : drafts[c.id]?.text;
        return (
          <li key={c.id}>
            <Link
              href={c.href}
              onClick={() => {
                haptic("light");
                markSeen(c.id);
              }}
              className="tap-row flex items-center gap-3 px-4 py-3 active:scale-100"
            >
              {c.avatar}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[15px]">
                  <span className={`truncate ${unread ? "font-bold" : "font-semibold"}`}>{c.title}</span>
                  {c.badge}
                  {c.time && <span className="flex-none text-[13px] text-muted">· {c.time}</span>}
                </div>
                <p className={`mt-0.5 truncate text-[15px] ${unread ? "font-semibold text-ink" : "text-muted"}`}>
                  {draft ? (
                    <>
                      <span className="font-semibold text-[#E5484D]">{lang === "fr" ? "Brouillon" : "Draft"} : </span>
                      {draft}
                    </>
                  ) : (
                    c.preview
                  )}
                </p>
              </div>
              {unread && <span aria-label={lang === "fr" ? "non lu" : "unread"} className="h-2.5 w-2.5 flex-none rounded-full bg-green" />}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
