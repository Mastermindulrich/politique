"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { useConfirm } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { I } from "@/app/components/ui/icons";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import type { Lang } from "@/lib/content";
import { clearNotifications, deleteNotification } from "@/lib/notify-actions";

export type Row = { id: string; href: string; body: React.ReactNode; unread: boolean };

/** Past this, releasing deletes the row. */
const DELETE_AT = 96;

/**
 * One notification, swipeable to the left to delete, like a mail app. A delete button is
 * always in the row as well: a swipe is invisible to anyone who does not think to try it,
 * and it is the only way at all with a mouse or a keyboard.
 */
function NotificationRow({ row, lang, onGone }: { row: Row; lang: Lang; onGone: (id: string) => void }) {
  const t = dict(lang);
  const el = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; sliding: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const remove = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    haptic("medium");
    // Gone from the list at once; put back if the server refuses.
    onGone(row.id);
    const r = await deleteNotification(row.id).catch(() => ({ ok: false as const, error: "network" }));
    if (!r.ok) toast({ text: t.notifications.deleteFailed, error: true });
  }, [busy, onGone, row.id, t.notifications.deleteFailed, toast]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") return;
    start.current = { x: e.clientX, y: e.clientY, sliding: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || !el.current) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.sliding) {
      // Up and down is the page scrolling; only a clearly sideways move takes the gesture.
      if (Math.abs(dy) > Math.abs(dx)) {
        start.current = null;
        return;
      }
      if (dx > -10) return;
      s.sliding = true;
      el.current.style.transition = "none";
    }
    el.current.style.transform = `translate3d(${Math.min(0, dx)}px,0,0)`;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s?.sliding || !el.current) return;
    const dx = e.clientX - s.x;
    el.current.style.transition = "transform .2s ease-out";
    if (-dx > DELETE_AT) {
      el.current.style.transform = "translate3d(-100%,0,0)";
      void remove();
      return;
    }
    el.current.style.transform = "";
  };

  return (
    <li className="relative overflow-hidden border-b border-line">
      {/* Shows through as the row slides away. */}
      <span aria-hidden="true" className="absolute inset-y-0 right-0 flex w-24 items-center justify-center bg-[#E5484D] text-white">
        <I.trash className="h-5 w-5" />
      </span>
      <div
        ref={el}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`relative flex bg-bg ${row.unread ? "bg-green-soft/40" : ""}`}
      >
        <Link href={row.href} className="flex min-w-0 flex-1 gap-3 px-4 py-3 transition-colors duration-150 hover:bg-paper/60 active:bg-paper">
          {row.body}
        </Link>
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          aria-label={t.notifications.delete}
          title={t.notifications.delete}
          className="icon-btn my-2 mr-2 flex-none self-start"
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
          <NotificationRow key={r.id} row={r} lang={lang} onGone={(id) => setGone((g) => [...g, id])} />
        ))}
      </ul>
    </>
  );
}
