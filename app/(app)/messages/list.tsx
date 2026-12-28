"use client";

import Link from "next/link";
import { useRef, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ActionSheet, type SheetAction } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { I } from "@/app/components/ui/icons";
import { allDrafts, DRAFTS_EVENT } from "@/lib/dm-drafts";
import { setConversationFlags } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { knowChat } from "@/lib/known";
import { t as dict } from "@/lib/i18n";

/** Conversations opened during this visit, so their dot goes at once. */
const SEEN = "dm-seen";
/** How long a finger stays on a conversation before its actions open. */
const LONG_PRESS = 420;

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
  /** The reader's own view of this conversation, kept per member. */
  pinned: boolean;
  archived: boolean;
  muted: boolean;
};

const MutedIcon = ({ className }: { className?: string }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d="M18 8a6 6 0 0 0-9.3-5" /><path d="M6 8c0 7-2 9-2 9h13" /><path d="M10.3 21a2 2 0 0 0 3.4 0" /><path d="m3 3 18 18" /></svg>
);
const ArchiveIcon = ({ className }: { className?: string }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="4" rx="1.5" /><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" /><path d="M10 12h4" /></svg>
);

/** What the reader has just changed here, before the server has answered. */
type Flags = { pinned?: boolean; archived?: boolean; muted?: boolean; unread?: boolean };

/**
 * The conversations, newest first, with two things the server cannot know: a conversation you
 * have started writing in comes to the top with its draft shown, and a conversation you have just
 * read loses its unread dot at once, without waiting for the server to answer.
 *
 * An unread message takes the line back from the draft. Showing the draft over it hid the fact
 * that someone had written, which is the one thing this list exists to tell you.
 *
 * Holding a conversation down opens what can be done with it: pinned to the top, archived out of
 * the way, marked unread again, or silenced. Each of those is this reader's own view of it, and
 * changes nothing for the other member.
 */
export function ConversationList({ rows, lang }: { rows: Row[]; lang: "fr" | "en" }) {
  const t = dict(lang);
  const router = useRouter();
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<string, { text: string; at: number }>>({});
  const [flags, setFlags] = useState<Record<string, Flags>>({});
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);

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

  // Opening one draws its name and picture at once (lib/known.ts).
  useEffect(() => {
    for (const r of rows) knowChat(r.id, { title: r.title, avatar: r.avatar, badge: r.badge });
  }, [rows]);

  const markSeen = (id: string) => {
    setSeen((s) => {
      const next = { ...s, [id]: Date.now() };
      try {
        sessionStorage.setItem(SEEN, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  /** Applied here at once, then sent; put back and said out loud if the server refuses. */
  const change = (id: string, next: Flags, revert: Flags) => {
    setFlags((f) => ({ ...f, [id]: { ...f[id], ...next } }));
    void setConversationFlags(id, { pinned: next.pinned, archived: next.archived, muted: next.muted, markedUnread: next.unread })
      .then((r) => {
        if (r.ok) {
          router.refresh();
          return;
        }
        setFlags((f) => ({ ...f, [id]: { ...f[id], ...revert } }));
        toast({ text: t.common.error, error: true });
      })
      .catch(() => {
        setFlags((f) => ({ ...f, [id]: { ...f[id], ...revert } }));
        toast({ text: t.common.error, error: true });
      });
  };

  const view = (c: Row) => {
    const f = flags[c.id] ?? {};
    const unread = (f.unread ?? c.unread) && (f.unread === true || !((seen[c.id] ?? 0) > c.at));
    return { pinned: f.pinned ?? c.pinned, archived: f.archived ?? c.archived, muted: f.muted ?? c.muted, unread };
  };

  const ordered = [...rows].sort((a, b) => {
    const va = view(a), vb = view(b);
    if (va.pinned !== vb.pinned) return va.pinned ? -1 : 1;
    const da = drafts[a.id]?.at ?? 0;
    const db = drafts[b.id]?.at ?? 0;
    if (da || db) return Math.max(db, b.at) - Math.max(da, a.at);
    return b.at - a.at;
  });
  const live = ordered.filter((c) => !view(c).archived);
  const archived = ordered.filter((c) => view(c).archived);

  const open = (id: string) => {
    haptic("medium");
    setMenuFor(id);
  };
  const pressStart = (id: string) => (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") return;
    const timer = window.setTimeout(() => {
      if (!press.current) return;
      press.current.fired = true;
      open(id);
    }, LONG_PRESS);
    press.current = { timer, x: e.clientX, y: e.clientY, fired: false };
  };
  const pressMove = (e: React.PointerEvent) => {
    const p = press.current;
    if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) {
      window.clearTimeout(p.timer);
      press.current = null;
    }
  };
  const pressEnd = () => {
    const p = press.current;
    if (p && !p.fired) {
      window.clearTimeout(p.timer);
      press.current = null;
    }
  };
  // The tap that ends a long press must not also open the conversation.
  const pressClick = (e: React.MouseEvent) => {
    if (press.current?.fired) {
      e.preventDefault();
      e.stopPropagation();
      press.current = null;
    }
  };

  const actions = (c: Row): SheetAction[] => {
    const v = view(c);
    return [
      {
        label: v.pinned ? t.messages.unpin : t.messages.pin,
        icon: <I.pin className="h-5 w-5" />,
        onSelect: () => change(c.id, { pinned: !v.pinned }, { pinned: v.pinned }),
      },
      {
        label: v.unread ? t.messages.markRead : t.messages.markUnread,
        icon: <I.check className="h-5 w-5" />,
        onSelect: () => {
          // Marked unread by hand: the dot comes back even though this phone has opened it.
          if (!v.unread) markSeen(c.id);
          change(c.id, { unread: !v.unread }, { unread: v.unread });
        },
      },
      {
        label: v.muted ? t.messages.unmute : t.messages.mute,
        icon: <MutedIcon className="h-5 w-5" />,
        onSelect: () => change(c.id, { muted: !v.muted }, { muted: v.muted }),
      },
      {
        label: v.archived ? t.messages.unarchive : t.messages.archive,
        icon: <ArchiveIcon className="h-5 w-5" />,
        onSelect: () => change(c.id, { archived: !v.archived }, { archived: v.archived }),
      },
    ];
  };

  const line = (c: Row) => {
    const v = view(c);
    // A message that arrived since wins the line: the draft is still waiting in the
    // conversation, but what is new there is what you need to see from the list.
    const draft = v.unread ? undefined : drafts[c.id]?.text;
    return (
      <li key={c.id}>
        <Link
          href={c.href}
          onClick={(e) => {
            pressClick(e);
            if (e.defaultPrevented) return;
            haptic("light");
            markSeen(c.id);
            setFlags((f) => ({ ...f, [c.id]: { ...f[c.id], unread: false } }));
          }}
          onPointerDown={pressStart(c.id)}
          onPointerMove={pressMove}
          onPointerUp={pressEnd}
          onPointerCancel={pressEnd}
          onContextMenu={(e) => { e.preventDefault(); open(c.id); }}
          className="tap-row flex items-center gap-3 px-4 py-3 active:scale-100"
        >
          {c.avatar}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[15px]">
              <span className={`truncate ${v.unread ? "font-bold" : "font-semibold"}`}>{c.title}</span>
              {c.badge}
              {c.time && <span className="flex-none text-[13px] text-muted">· {c.time}</span>}
            </div>
            <p className={`mt-0.5 truncate text-[15px] ${v.unread ? "font-semibold text-ink" : "text-muted"}`}>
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
          <span className="flex flex-none items-center gap-1.5">
            {v.muted && <span aria-label={t.messages.mutedLabel} className="text-muted"><MutedIcon className="h-4 w-4" /></span>}
            {v.pinned && <I.pin aria-label={t.messages.pinnedLabel} className="h-4 w-4 text-muted" />}
            {v.unread && <span aria-label={lang === "fr" ? "non lu" : "unread"} className="h-2.5 w-2.5 rounded-full bg-green" />}
          </span>
        </Link>
      </li>
    );
  };

  const target = menuFor ? rows.find((r) => r.id === menuFor) : undefined;

  return (
    <>
      <ul>{live.map(line)}</ul>
      {archived.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setShowArchived((x) => !x)}
            aria-expanded={showArchived}
            className="tap-row flex min-h-[52px] w-full items-center gap-3 border-t border-line px-4 text-[15px] font-semibold text-muted active:scale-100"
          >
            <ArchiveIcon className="h-5 w-5" />
            <span className="flex-1 text-left">{t.messages.archivedTitle}</span>
            <span>{archived.length}</span>
          </button>
          {showArchived && <ul className="border-t border-line/60">{archived.map(line)}</ul>}
        </>
      )}
      <ActionSheet
        open={Boolean(target)}
        onClose={() => setMenuFor(null)}
        title={target?.title}
        cancel={t.common.cancel}
        actions={target ? actions(target) : []}
      />
    </>
  );
}
