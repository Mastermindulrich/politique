"use client";
/* eslint-disable @next/next/no-img-element */
import { SmartImg } from "@/app/components/ui/smart-img";
import { useEffect, useState } from "react";
import { browserClient } from "@/lib/supabase/lazy";
import type { Profile } from "@/lib/types";
import { NameBadge } from "./ui/badge";

/** The "@word" being typed right before the caret, if any. */
export function mentionAt(text: string, caret: number): { start: number; q: string } | null {
  const m = /(?:^|[^\w@])@([A-Za-z0-9_]{0,20})$/.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[1].length - 1, q: m[1] };
}

/**
 * Suggestions under the composer while an @handle is typed: anyone who has not blocked
 * the writer (followed accounts first). The list comes from mention_suggestions (0015).
 */
export function MentionSuggest({ q, lang, onPick }: { q: string | null; lang: "fr" | "en"; onPick: (handle: string) => void }) {
  const [list, setList] = useState<Profile[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (q === null) return setList([]);
    let live = true;
    const timer = setTimeout(async () => {
      const supabase = await browserClient();
      const { data } = await supabase.rpc("mention_suggestions", { q, lim: 6 });
      if (live) { setList((data ?? []) as Profile[]); setActive(0); }
    }, 150);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);

  // Arrow keys and Enter pick from the list while it is open; the textarea keeps focus.
  useEffect(() => {
    if (!list.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % list.length); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + list.length) % list.length); }
      else if ((e.key === "Enter" || e.key === "Tab") && !e.metaKey && !e.ctrlKey) { e.preventDefault(); onPick(list[active].handle); }
      else if (e.key === "Escape") setList([]);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [list, active, onPick]);

  if (q === null || !list.length) return null;
  return (
    <ul role="listbox" aria-label={lang === "fr" ? "Mentionner" : "Mention"} className="mb-2 overflow-hidden glass-thick rounded-[20px]">
      {list.map((p, i) => (
        <li key={p.id} role="option" aria-selected={i === active}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(p.handle)}
            data-pressed={i === active ? "" : undefined}
            className="tap-row flex w-full items-center gap-3 px-3 py-2 text-left"
          >
            {p.avatar_url ? <SmartImg src={p.avatar_url} alt="" className="h-8 w-8 flex-none rounded-full object-cover" /> : <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-green-soft text-[13px] font-bold text-green-deep">{p.display_name.slice(0, 1).toUpperCase()}</span>}
            <span className="min-w-0">
              <span className="flex items-center gap-1 text-[14px] font-bold"><span className="truncate">{p.display_name}</span><NameBadge p={p} size={14} lang={lang} /></span>
              <span className="block truncate text-[13px] text-muted">@{p.handle}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
