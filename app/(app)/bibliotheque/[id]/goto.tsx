"use client";

import { useState } from "react";
import { haptic } from "@/lib/haptics";

/** Jump straight to an article by its number. */
export function GoToArticle({ lang, max }: { lang: "fr" | "en"; max: number }) {
  const [n, setN] = useState("");
  return (
    <form
      role="search"
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const el = document.getElementById(`article-${Number(n)}`);
        if (el) {
          history.replaceState(history.state, "", `#article-${Number(n)}`);
          el.scrollIntoView({ block: "start" });
          el.classList.add("ring-2", "ring-green/40");
          setTimeout(() => el.classList.remove("ring-2", "ring-green/40"), 1600);
        }
      }}
    >
      <label className="sr-only" htmlFor="goto-article">{lang === "fr" ? "Aller à l'article" : "Go to article"}</label>
      <input id="goto-article" inputMode="numeric" pattern="[0-9]*" enterKeyHint="go" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={lang === "fr" ? `Article n° (1 à ${max})` : `Article no. (1 to ${max})`} value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, "").slice(0, 3))} className="input h-10 flex-1" />
      <button type="submit" className="btn-dark btn-sm h-10">{lang === "fr" ? "Aller" : "Go"}</button>
    </form>
  );
}

/**
 * A line of the contents, or an article's own number. The browser's own jump to an #id replaces
 * the screen and lands hard; the move is made here instead, and the address is rewritten after
 * it so the article can still be shared. `html { scroll-padding-top }` keeps it below the bar.
 */
export function JumpLink({ to, className, children }: { to: string; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={`#${to}`}
      className={className}
      onClick={(e) => {
        const el = document.getElementById(to);
        if (!el) return;
        e.preventDefault();
        haptic("light");
        el.scrollIntoView({ behavior: "smooth" });
        history.replaceState(history.state, "", `#${to}`);
      }}
    >
      {children}
    </a>
  );
}
