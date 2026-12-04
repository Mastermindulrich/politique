"use client";

import { useEffect, useState } from "react";
import { Sheet } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { I } from "@/app/components/ui/icons";
import { forwardMessage, forwardTargets } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";

/** Send this message on to another conversation: pick one, and it is sent as a new message. */
export function ForwardSheet({ messageId, conversationId, lang, onClose }: {
  messageId: string;
  /** The conversation it is already in, so it is not offered as a destination. */
  conversationId: string;
  lang: "fr" | "en";
  onClose: () => void;
}) {
  const t = dict(lang);
  const toast = useToast();
  const [items, setItems] = useState<{ id: string; title: string; group: boolean }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void forwardTargets()
      .then((r) => live && setItems(r.ok ? r.data!.items.filter((x) => x.id !== conversationId) : []))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [conversationId]);

  const pick = async (to: string) => {
    if (busy) return;
    setBusy(to);
    haptic("light");
    const r = await forwardMessage(messageId, to).catch(() => ({ ok: false as const, error: "network" }));
    setBusy(null);
    if (!r.ok) {
      toast({ text: r.error === "nothing-to-forward" ? t.messages.nothingToForward : t.common.error, error: true });
      return;
    }
    toast({ text: t.messages.forwarded });
    onClose();
  };

  return (
    <Sheet open onClose={onClose} label={t.messages.forwardTo}>
      <p className="px-5 pb-2 pt-1 text-[17px] font-bold">{t.messages.forwardTo}</p>
      {items === null ? (
        <p className="px-5 pb-6 text-[15px] text-muted">{t.common.loading}</p>
      ) : items.length === 0 ? (
        <p className="px-5 pb-6 text-[15px] text-muted">{t.messages.empty}</p>
      ) : (
        <ul className="max-h-[56vh] overflow-y-auto px-2 pb-2">
          {items.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void pick(c.id)}
                className="tap-row flex min-h-[56px] w-full items-center gap-3 rounded-2xl px-3 text-left text-[16px] font-semibold active:scale-100 disabled:opacity-50"
              >
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep">
                  {c.group ? <I.people className="h-5 w-5" /> : <I.user className="h-5 w-5" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                {busy === c.id && <span className="h-4 w-4 flex-none animate-spin rounded-full border-2 border-green/30 border-t-green" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
