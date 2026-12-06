"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Wordmark } from "./components/wordmark";
import { reportError } from "@/lib/telemetry";

/** Shown instead of a blank "Application error" page when something breaks inside a page. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
    reportError(error, "page");
  }, [error]);
  return <ErrorScreen onRetry={reset} />;
}

export function ErrorScreen({ onRetry }: { onRetry: () => void }) {
  // This screen may be all that is left of the page, so it reads the language itself: the
  // cookie the language switch and the member's settings keep up to date.
  const [fr, setFr] = useState(true);
  useEffect(() => {
    try {
      setFr(!/(?:^|; )lang=en(?:;|$)/.test(document.cookie));
    } catch {
      /* Cookies unreadable: French, the default. */
    }
  }, []);
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-paper px-6 text-center">
      <Wordmark />
      <h1 className="mt-8 font-display text-[24px] font-bold leading-tight text-ink">{fr ? "Oups, cette page n'a pas pu s'afficher." : "Sorry, this page could not load."}</h1>
      <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-muted">
        {fr
          ? "Réessayez dans un instant. Si vous utilisez la traduction automatique du navigateur, désactivez-la puis rechargez la page."
          : "Try again in a moment. If your browser is translating the page automatically, turn that off and reload."}
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-2">
        <button type="button" onClick={onRetry} className="btn-primary h-11 px-6">{fr ? "Réessayer" : "Try again"}</button>
        <Link href="/" className="btn-ghost h-11 px-6">{fr ? "Retour à l'accueil" : "Back to home"}</Link>
      </div>
    </main>
  );
}
