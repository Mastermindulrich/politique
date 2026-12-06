"use client";

import { useState } from "react";
import { addMutedWord, removeMutedWord } from "@/lib/feed-control-actions";
import { haptic } from "@/lib/haptics";
import { useToast } from "@/app/components/ui/toast";
import { Group, GroupNote, GroupTitle, PanelIntro } from "./ui";
import { useSafeTransition } from "@/lib/safe-transition";

type Lang = "fr" | "en";

/** Muted words: never see posts containing them in "Pour vous" or "Abonnements". */
export function MutedWords({ lang, initial }: { lang: Lang; initial: string[] }) {
  const fr = lang === "fr";
  const toast = useToast();
  const [words, setWords] = useState(initial);
  const [draft, setDraft] = useState("");
  const [pending, start] = useSafeTransition();

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const w = draft.trim();
    if (w.length < 2) return;
    start(async () => {
      const r = await addMutedWord(w);
      if (!r.ok) {
        haptic("error");
        toast({ text: r.error === "limit" ? (fr ? "200 mots au maximum." : "200 words at most.") : fr ? "Mot impossible à ajouter." : "Could not add that word.", error: true });
        return;
      }
      haptic("success");
      setWords((list) => (list.includes(r.word) ? list : [r.word, ...list]));
      setDraft("");
    });
  };
  const remove = (w: string) => {
    haptic("light");
    setWords((list) => list.filter((x) => x !== w));
    start(async () => {
      const r = await removeMutedWord(w);
      if (!r.ok) setWords((list) => [w, ...list]);
    });
  };

  return (
    <div className="pb-8">
      <PanelIntro>
        {fr
          ? "Les publications qui contiennent ces mots ou ces #hashtags n'apparaissent plus dans vos fils. Personne n'en est informé."
          : "Posts containing these words or #hashtags no longer show in your feeds. Nobody is told."}
      </PanelIntro>
      <form onSubmit={add} className="flex gap-2 px-4 pt-3">
        <input
          className="input flex-1"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={40}
          placeholder={fr ? "Un mot ou un #hashtag" : "A word or a #hashtag"}
          aria-label={fr ? "Mot à masquer" : "Word to mute"}
          autoCapitalize="none"
          autoCorrect="off"
          enterKeyHint="done"
        />
        <button type="submit" className="btn-primary flex-none" disabled={pending || draft.trim().length < 2}>
          {fr ? "Masquer" : "Mute"}
        </button>
      </form>
      <GroupTitle>
        {fr ? "Mots masqués" : "Muted words"} {words.length > 0 && <span className="font-normal">· {words.length}</span>}
      </GroupTitle>
      <Group>
        {words.length ? (
          <ul className="divide-y divide-line">
            {words.map((w) => (
              <li key={w} className="flex min-h-[52px] items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0 truncate text-[15px] font-semibold">{w}</span>
                <button type="button" onClick={() => remove(w)} className="btn-ghost btn-sm flex-none">
                  {fr ? "Réafficher" : "Unmute"}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-5 text-center text-[14px] text-muted">{fr ? "Aucun mot masqué." : "No muted words."}</p>
        )}
      </Group>
      <GroupNote>
        {fr
          ? "Majuscules et accents ne comptent pas : « Élection » masque aussi « election ». Seuls les mots entiers sont masqués."
          : "Case and accents don't matter: “Élection” also mutes “election”. Only whole words are muted."}
      </GroupNote>
    </div>
  );
}
