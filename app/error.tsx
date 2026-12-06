"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useCallback, useEffect, useState } from "react";
import { Wordmark } from "./components/wordmark";
import { reportError } from "@/lib/telemetry";

/** Shown instead of a blank "Application error" page when something breaks inside a page. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const retry = useRetry(error, reset);
  return <ErrorScreen onRetry={retry} />;
}

/**
 * What "Réessayer" does. reset() alone only draws the same broken result again: the page's data
 * has to be asked for again too (router.refresh), in the same transition. A page whose code is
 * gone because the site was updated since it opened is reloaded once. When the phone comes back
 * online, it retries by itself.
 */
export function useRetry(error: Error & { digest?: string }, reset: () => void) {
  const router = useRouter();
  const retry = useCallback(() => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  }, [router, reset]);
  useEffect(() => {
    console.error(error);
    reportError(error, "page");
    const msg = `${error?.name ?? ""} ${error?.message ?? ""}`;
    if (/ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module|Server Action .* was not found/i.test(msg)) {
      try {
        const key = "pq-reloaded-after-update";
        const last = Number(sessionStorage.getItem(key) || 0);
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      } catch {
        /* Storage refused: leave the button to the person. */
      }
    }
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [error, retry]);
  return retry;
}

export function ErrorScreen({ onRetry, inset = false }: { onRetry: () => void; inset?: boolean }) {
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
    <main className={`flex flex-col items-center justify-center px-6 text-center ${inset ? "min-h-[60dvh] py-16" : "min-h-[100dvh] bg-paper"}`}>
      {!inset && <Wordmark />}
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
