"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { S } from "@/app/components/ui/icons-social";
import { Sheet } from "@/app/components/ui/sheet";
import { leaveConversation } from "@/lib/social-actions";
import { t as dict } from "@/lib/i18n";
import { social } from "@/lib/i18n-social";
import { useSafeTransition } from "@/lib/safe-transition";

export function LeaveGroup({ conversationId, lang }: { conversationId: string; lang: "fr" | "en" }) {
  const t = dict(lang);
  const s = social(lang);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useSafeTransition();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={s.messages.leave} title={s.messages.leave} className="icon-btn -mr-2" >
        <S.exit className="h-5 w-5" />
      </button>
      {/* The shared sheet: it rises, carries a grab handle, and a tap outside or the back gesture closes it. */}
      <Sheet open={open} onClose={() => setOpen(false)} label={s.messages.leave}>
        <div className="px-5 pb-2 pt-1">
          <h2 className="font-display text-center text-xl font-bold">{s.messages.leave}</h2>
          <p className="mt-2 text-center text-[15px] leading-relaxed text-muted">{s.messages.leaveConfirm}</p>
          <div className="mt-5 space-y-2">
            <button
              type="button"
              className="btn w-full bg-[#E5484D] text-white active:scale-[0.98]"
              disabled={pending}
              onClick={() => start(async () => {
                const r = await leaveConversation(conversationId);
                if (r.ok) router.replace("/messages");
              })}
            >
              {pending ? t.common.loading : s.messages.leave}
            </button>
            <button type="button" className="btn btn-ghost w-full active:scale-[0.98]" onClick={() => setOpen(false)}>{t.common.cancel}</button>
          </div>
        </div>
      </Sheet>
    </>
  );
}
