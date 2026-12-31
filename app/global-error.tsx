"use client";

import "./globals.css";
import { useEffect } from "react";
import { reportError } from "@/lib/telemetry";
import { ErrorScreen } from "./error";
import { fontClasses } from "./fonts";

const AGAIN = "pq-global-reload";

/**
 * Last resort when the root layout itself fails: same friendly screen, full page reload to retry.
 * It reloads by itself too, a few seconds later or when the phone is back online, once a minute at
 * most: nobody should have to find the button after a tunnel.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
    reportError(error, "global");
    const again = () => {
      if (navigator.onLine === false || document.visibilityState !== "visible") return;
      try {
        if (Date.now() - Number(sessionStorage.getItem(AGAIN) || 0) < 60_000) return;
        sessionStorage.setItem(AGAIN, String(Date.now()));
      } catch {
        return; // Storage refused: a reload could go round for ever, the button stays.
      }
      window.location.reload();
    };
    const timer = window.setTimeout(again, 2500);
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [error]);
  return (
    <html lang="fr" data-theme="system" className={fontClasses}>
      <body>
        <ErrorScreen onRetry={() => window.location.reload()} />
      </body>
    </html>
  );
}
