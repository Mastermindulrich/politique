"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { Wordmark } from "./components/wordmark";
import { reportError } from "@/lib/telemetry";

/** Shown instead of a blank "Application error" page when something breaks inside a page. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [retry, busy] = useRetry(error, reset);
  return <ErrorScreen onRetry={retry} busy={busy} />;
}

/**
 * What "Réessayer" does. reset() alone only draws the same broken result again: the page's data
 * has to be asked for again too (router.refresh), in the same transition. A page whose code is
 * gone because the site was updated since it opened is reloaded once.
 *
 * It also retries by itself: when the phone comes back online or the
 * person comes back to the app, and up to three times, waiting
 * longer each time (AUTO), because a database that did not answer usually does seconds later. The
 * waits are uneven on purpose, so everyone who met the same failure does not come back at once.
 */
const AUTO = [2500, 8000, 25_000];
/** The tries already made on an address: a page that fails again draws a new error screen. */
let auto = { path: "", tries: 0, at: 0 };

export function useRetry(error: Error & { digest?: string }, reset: () => void): [() => void, boolean] {
  const router = useRouter();
  const [busy, start] = useTransition();
  const retry = useCallback(() => {
    start(() => {
      router.refresh();
      reset();
    });
  }, [router, reset]);
  useEffect(() => {
    const path = window.location.pathname;
    if (auto.path !== path || Date.now() - auto.at > 120_000) auto = { path, tries: 0, at: Date.now() };
    const wait = AUTO[auto.tries];
    if (wait === undefined) return;
    const timer = setTimeout(() => {
      // Offline, or the app is behind another one: "online" below, or coming back, asks again.
      if (!navigator.onLine || document.hidden) return;
      auto = { path, tries: auto.tries + 1, at: Date.now() };
      retry();
    }, wait * (1 + Math.random() * 0.4));
    return () => clearTimeout(timer);
  }, [error, retry]);
  useEffect(() => {
    console.error(error);
    // Once per failure, not once per automatic try.
    if (auto.tries === 0) reportError(error, "page");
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
    const back = () => document.visibilityState === "visible" && retry();
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", back);
    };
  }, [error, retry]);
  return [retry, busy];
}

export function ErrorScreen({ onRetry, busy = false, inset = false }: { onRetry: () => void; busy?: boolean; inset?: boolean }) {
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
        <button type="button" onClick={onRetry} aria-busy={busy} className={`btn-primary h-11 px-6 ${busy ? "opacity-70" : ""}`}>{busy ? (fr ? "Nouvel essai…" : "Trying again…") : fr ? "Réessayer" : "Try again"}</button>
        <Link href="/" className="btn-ghost h-11 px-6">{fr ? "Retour à l'accueil" : "Back to home"}</Link>
      </div>
    </main>
  );
}
