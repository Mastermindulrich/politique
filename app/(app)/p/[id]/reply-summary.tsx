"use client";

import { useEffect, useState } from "react";
import { appleCaps, summarizeOnDevice } from "@/lib/apple";
import { haptic } from "@/lib/haptics";

type Lang = "fr" | "en";
const L = {
  fr: { ask: "Résumer les réponses", working: "Résumé en cours…", title: "Résumé des réponses", note: "Fait sur votre iPhone par Apple Intelligence. Peut contenir des erreurs : lisez les réponses.", failed: "Résumé indisponible pour ce fil.", hide: "Masquer" },
  en: { ask: "Summarize replies", working: "Summarizing…", title: "Summary of the replies", note: "Made on your iPhone by Apple Intelligence. It can be wrong: read the replies.", failed: "No summary for this thread.", hide: "Hide" },
};

/**
 * On a post with many replies, in the iPhone app on an iPhone with Apple Intelligence: a short,
 * neutral summary of the replies, made on the phone by Apple's model (nothing is sent to us or
 * anyone; no cost). Shown only when asked; hidden everywhere else.
 */
export function ReplySummary({ replies, lang }: { replies: string[]; lang: Lang }) {
  const t = L[lang];
  const [able, setAble] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let on = true;
    void appleCaps().then((c) => on && setAble(Boolean(c?.ai && (lang === "en" || c.aiFrench))));
    return () => {
      on = false;
    };
  }, [lang]);

  if (!able || replies.length < 5) return null;

  const run = async () => {
    if (text) return setText(null);
    setBusy(true);
    setFailed(false);
    const input = replies.map((r, i) => `${i + 1}. ${r.replace(/\s+/g, " ").trim()}`).join("\n");
    const out = await summarizeOnDevice(input, lang, "replies");
    setBusy(false);
    if (!out) {
      haptic("error");
      return setFailed(true);
    }
    haptic("light");
    setText(out);
  };

  return (
    <div className="border-b border-line px-4 py-2.5">
      <button type="button" onClick={run} disabled={busy} className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-green-deep disabled:opacity-60">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg>
        {busy ? t.working : text ? t.hide : t.ask}
      </button>
      {text && (
        <div role="status" className="mt-2 rounded-2xl bg-paper px-3.5 py-3">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">{t.title}</p>
          <p className="mt-1 text-[14.5px] leading-snug">{text}</p>
          <p className="mt-1.5 text-[11.5px] text-muted">{t.note}</p>
        </div>
      )}
      {failed && <p role="status" className="mt-1 text-[12px] text-muted">{t.failed}</p>}
    </div>
  );
}
