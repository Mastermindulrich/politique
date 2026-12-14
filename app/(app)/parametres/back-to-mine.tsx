"use client";

import { useState } from "react";
import { goTo } from "@/app/components/shell/accounts";
import { I } from "@/app/components/ui/icons";

/** "Back to my account": ends the work for the office account on this device. */
export function BackToMine({ lang, name }: { lang: "fr" | "en"; name: string }) {
  const fr = lang === "fr";
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        if (!(await goTo(null))) setBusy(false);
      }}
      className="tap-row flex min-h-[56px] w-full items-center gap-3.5 px-4 py-3 text-left"
    >
      <span className="text-muted">{I.user({ className: "h-[20px] w-[20px]" })}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold">{fr ? "Revenir à mon compte" : "Back to my account"}</span>
        <span className="block text-[13px] text-muted">{name}</span>
      </span>
      {busy && <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-green" aria-hidden="true" />}
    </button>
  );
}
