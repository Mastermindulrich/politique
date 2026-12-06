"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { labelPost } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { t as dict } from "@/lib/i18n";
import { useSafeTransition } from "@/lib/safe-transition";

type Label = "contexte" | "contestee" | "fausse" | "satire" | "officiel";

/**
 * Moderators and verified media can attach a context or fact-check label to a post. Opened from
 * the post's ⋯ menu, in a sheet, so the conversation page itself stays about replying.
 */
export function LabelForm({ postId, lang, onDone }: { postId: string; lang: "fr" | "en"; onDone: () => void }) {
  const t = dict(lang);
  const router = useRouter();
  const [label, setLabel] = useState<Label>("contexte");
  const [note, setNote] = useState("");
  const [source, setSource] = useState("");
  const [pending, start] = useSafeTransition();

  return (
    <form
      className="flex flex-col gap-3 px-4 pb-3 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await labelPost({ postId, label, note, source_url: source || undefined });
          if (r.ok) {
            haptic("success");
            onDone();
            router.refresh();
          } else haptic("error");
        });
      }}
    >
      <div>
        <h2 className="text-[17px] font-bold">{lang === "fr" ? "Étiquette de vérification" : "Fact-check label"}</h2>
        <p className="mt-0.5 text-[13px] text-muted">{lang === "fr" ? "Visible par tous, sous le post. Réservé à la modération et aux médias vérifiés." : "Shown to everyone under the post. For moderators and verified media."}</p>
      </div>
      <select className="select h-11" value={label} onChange={(e) => setLabel(e.target.value as Label)} aria-label="Label">
        {(Object.keys(t.post.labels) as Label[]).map((l) => (
          <option key={l} value={l}>{t.post.labels[l]}</option>
        ))}
      </select>
      <textarea className="textarea min-h-[80px]" maxLength={500} required value={note} onChange={(e) => setNote(e.target.value)} placeholder={lang === "fr" ? "Ce que les lecteurs doivent savoir" : "What readers should know"} />
      <input className="input h-11" type="url" inputMode="url" value={source} onChange={(e) => setSource(e.target.value)} placeholder={lang === "fr" ? "Lien source" : "Source link"} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={onDone}>{t.common.cancel}</button>
        <button type="submit" className="btn-primary btn-sm" disabled={pending}>{t.common.save}</button>
      </div>
    </form>
  );
}
