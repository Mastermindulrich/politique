"use client";

import { useEffect, useState } from "react";
import { wordsFromPath } from "@/lib/not-found-words";

/** A search box filled from the broken address, so a mistyped or old link is one tap from the right page. */
export function NotFoundSearch({ fr }: { fr: boolean }) {
  const [q, setQ] = useState("");
  useEffect(() => setQ(wordsFromPath(window.location.pathname)), []);
  return (
    <form action="/explorer" method="get" role="search" className="mt-7 flex w-full max-w-sm gap-2">
      <label className="sr-only" htmlFor="nf-q">{fr ? "Rechercher" : "Search"}</label>
      <input
        id="nf-q"
        name="q"
        type="search"
        className="input h-11 flex-1 text-[16px]"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={fr ? "Une démarche, une commune, un élu…" : "A procedure, a commune, an official…"}
        enterKeyHint="search"
        autoComplete="off"
      />
      <button type="submit" className="btn-primary h-11 px-5">{fr ? "Chercher" : "Search"}</button>
    </form>
  );
}
