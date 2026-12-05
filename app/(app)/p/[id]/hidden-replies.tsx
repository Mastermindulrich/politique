"use client";

import { useState } from "react";
import { haptic } from "@/lib/haptics";

/** Replies the conversation's author tucked away: one tap shows them, nothing is deleted. */
export function HiddenReplies({ lang, count, children }: { lang: "fr" | "en"; count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const fr = lang === "fr";
  return (
    <div className="border-b border-line">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => { haptic("selection"); setOpen((o) => !o); }}
        className="tap-row flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] font-semibold text-muted"
      >
        <span>{fr ? `Réponses masquées par l'auteur · ${count}` : `Replies hidden by the author · ${count}`}</span>
        <span className="text-green-deep">{open ? (fr ? "Masquer" : "Hide") : fr ? "Afficher" : "Show"}</span>
      </button>
      {open && <div className="border-t border-line">{children}</div>}
    </div>
  );
}
