"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** A part of a page that could not be read, with a button to ask again. Never "nothing here" (lib/must-read.ts).
 *  Its name is looked for in answers, so that a copy with a hole is never kept (lib/screen-memory.ts). */
export function LoadFailed({ lang, what, className = "" }: { lang: "fr" | "en"; what?: { fr: string; en: string }; className?: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const fr = lang === "fr";
  return (
    <p role="status" className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-muted ${className}`}>
      <span>{what?.[lang] ?? (fr ? "Cette partie n'a pas pu être chargée." : "This part could not be loaded.")}</span>
      <button type="button" disabled={busy} onClick={() => start(() => router.refresh())} className="text-action min-h-[44px] disabled:opacity-60">
        {busy ? (fr ? "Nouvel essai…" : "Trying again…") : fr ? "Réessayer" : "Try again"}
      </button>
    </p>
  );
}
