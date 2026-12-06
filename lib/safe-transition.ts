"use client";

import { useCallback, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { useToast } from "@/app/components/ui/toast";

/**
 * What went wrong when a server action did not answer: the phone lost its connection, the site was
 * updated since the page was opened (the action's id is gone), or the server failed.
 */
export type Failure = "offline" | "updated" | "server";

export function failureOf(e: unknown): Failure {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  if (/Server Action .* was not found|UnrecognizedActionError|failed-to-find-server-action/i.test(msg)) return "updated";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  if (e instanceof TypeError || /Failed to fetch|Load failed|NetworkError|network/i.test(msg)) return "offline";
  return "server";
}

const copy = {
  fr: {
    offline: "Pas de connexion. Rien n'est perdu, réessayez.",
    updated: "POLITIQUE vient d'être mis à jour.",
    server: "Ça n'a pas marché. Réessayez dans un instant.",
    reload: "Recharger",
  },
  en: {
    offline: "No connection. Nothing is lost, try again.",
    updated: "POLITIQUE was just updated.",
    server: "That didn't work. Try again in a moment.",
    reload: "Reload",
  },
};

function lang(): "fr" | "en" {
  return typeof document !== "undefined" && document.documentElement.lang === "en" ? "en" : "fr";
}

/** The words for a failure, in the page's language. */
export function failureText(f: Failure): string {
  return copy[lang()][f];
}

/**
 * Like React's useTransition, for buttons and forms that call server actions. When the action
 * throws (no network, a site update since the page opened, a server error), the page stays as it
 * is with what the person typed, a red strip says what happened, and `onFail` lets the caller undo
 * a change it showed in advance. Without this, the error reached the page's error screen and the
 * text being written was lost. Redirects and not-found from the action still go through.
 */
export function useSafeTransition(): [
  boolean,
  (fn: () => unknown, onFail?: (f: Failure) => void) => void,
] {
  const [pending, start] = useTransition();
  const toast = useToast();
  const run = useCallback(
    (fn: () => unknown, onFail?: (f: Failure) => void) => {
      start(async () => {
        try {
          await fn();
        } catch (e) {
          unstable_rethrow(e);
          const f = failureOf(e);
          console.error("[action]", e);
          try {
            onFail?.(f);
          } catch {}
          toast({
            text: failureText(f),
            error: true,
            ms: f === "updated" ? 8000 : 4000,
            ...(f === "updated" ? { reload: copy[lang()].reload } : {}),
          });
        }
      });
    },
    [start, toast],
  );
  return [pending, run];
}

/**
 * For code that calls a server action outside a transition: the result, or null when the action
 * threw for a reason other than a redirect (the caller then says it failed).
 */
export async function attempt<T>(p: Promise<T> | (() => Promise<T>)): Promise<T | null> {
  try {
    return await (typeof p === "function" ? p() : p);
  } catch (e) {
    unstable_rethrow(e);
    console.error("[action]", e);
    return null;
  }
}
