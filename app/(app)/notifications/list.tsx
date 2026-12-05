"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useRef, useState } from "react";
import { useConfirm } from "@/app/components/ui/sheet";
import { SWIPE_OPEN, useSwipeDelete } from "@/app/components/ui/swipe-delete";
import { useToast } from "@/app/components/ui/toast";
import { I } from "@/app/components/ui/icons";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import type { Lang } from "@/lib/content";
import { clearNotifications, deleteNotification } from "@/lib/notify-actions";

export type Row = { id: string; href: string; body: React.ReactNode; unread: boolean };

/**
 * One notification. Swipe it to the left to delete it, like a mail app: it follows the finger the
 * whole way (app/components/ui/swipe-delete.tsx). A small delete button is always in the row as
 * well: a swipe is invisible to anyone who does not think to try it, and it is the only way at
 * all with a mouse or a keyboard.
 */
function NotificationRow({ row, lang, onGone, onBack }: { row: Row; lang: Lang; onGone: (id: string) => void; onBack: (id: string) => void }) {
  const t = dict(lang);
  const li = useRef<HTMLLIElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const bin = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const refused = useRef(false);

  const swipe = useSwipeDelete({
    li,
    row: el,
    under,
    bin,
    onDelete: async () => {
      haptic("medium");
      // Leaves the list at once; comes back if the server refuses.
      const r = await deleteNotification(row.id).catch(() => ({ ok: false as const, error: "network" }));
      if (r.ok) return;
      refused.current = true;
      toast({ text: t.notifications.deleteFailed, error: true });
      onBack(row.id);
    },
    onGone: () => !refused.current && onGone(row.id),
  });

  return (
    <li ref={li} className="swipe-row relative overflow-hidden border-b border-line">
      {/* Behind the row, and only there while the row is to the left of its place. */}
      <div ref={under} aria-hidden="true" className="invisible absolute inset-0 bg-[#E5484D]" style={{ clipPath: "inset(0 0 0 100%)" }}>
        <button
          ref={bin}
          type="button"
          tabIndex={-1}
          onClick={swipe.confirm}
          className="absolute inset-y-0 right-0 flex items-center justify-center text-white"
          style={{ width: SWIPE_OPEN }}
        >
          <I.trash className="h-[22px] w-[22px]" />
        </button>
      </div>
      {/* Solid, so nothing of the red shows through a row at rest; the unread tint lies on top. */}
      <div ref={el} className="relative flex bg-bg">
        {row.unread && <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-green-soft/40" />}
        <Link
          href={row.href}
          onClick={swipe.guard}
          draggable={false}
          className="relative flex min-w-0 flex-1 gap-3 px-4 py-3 transition-colors duration-150 hover:bg-paper/60 active:bg-paper"
        >
          {row.body}
        </Link>
        <button
          type="button"
          onClick={swipe.dismiss}
          aria-label={t.notifications.delete}
          title={t.notifications.delete}
          className="icon-btn relative my-2 mr-2 flex-none self-start text-muted"
        >
          <I.x className="h-4 w-4" />
        </button>
      </div>
    </li>
  );
}

export function NotificationList({ rows, lang }: { rows: Row[]; lang: Lang }) {
  const t = dict(lang);
  const router = useRouter();
  const ask = useConfirm();
  const toast = useToast();
  const [gone, setGone] = useState<string[]>([]);
  /** A row the server refused to delete is drawn afresh, back in its place. */
  const [again, setAgain] = useState<Record<string, number>>({});
  const left = rows.filter((r) => !gone.includes(r.id));

  if (left.length === 0) {
    return <p className="px-4 py-16 text-center text-[15px] text-muted">{t.notifications.empty}</p>;
  }

  return (
    <>
      <div className="flex justify-end border-b border-line px-4 py-2">
        <button
          type="button"
          className="text-action text-[14px]"
          onClick={async () => {
            const yes = await ask({ title: t.notifications.clearAll, body: t.notifications.clearAllAsk, confirm: t.notifications.clearAll, danger: true });
            if (!yes) return;
            haptic("medium");
            const r = await clearNotifications().catch(() => ({ ok: false as const, error: "network" }));
            if (!r.ok) {
              toast({ text: t.notifications.deleteFailed, error: true });
              return;
            }
            setGone(rows.map((x) => x.id));
            toast({ text: t.notifications.cleared });
            router.refresh();
          }}
        >
          {t.notifications.clearAll}
        </button>
      </div>
      <ul>
        {left.map((r) => (
          <NotificationRow
            key={`${r.id}:${again[r.id] ?? 0}`}
            row={r}
            lang={lang}
            onGone={(id) => setGone((g) => (g.includes(id) ? g : [...g, id]))}
            onBack={(id) => {
              setGone((g) => g.filter((x) => x !== id));
              setAgain((a) => ({ ...a, [id]: (a[id] ?? 0) + 1 }));
            }}
          />
        ))}
      </ul>
    </>
  );
}
