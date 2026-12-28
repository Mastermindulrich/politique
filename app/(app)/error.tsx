"use client";

import { ErrorScreen, useRetry } from "../error";

/**
 * A page inside the app that fails keeps the app around it (menu, tab bar, header), so the person
 * can retry or go elsewhere without being thrown out to a bare screen.
 */
export default function AppPageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [retry, busy] = useRetry(error, reset);
  return <ErrorScreen onRetry={retry} busy={busy} inset />;
}
