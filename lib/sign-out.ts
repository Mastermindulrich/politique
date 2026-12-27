"use client";

import { forgetSavedSession } from "./session-backup";

/**
 * Signs out and opens the next screen with a full page load: the join screen in the app, the home
 * page on the website. A full load leaves nothing of the account in the page (screens kept in
 * memory, live channels), and nothing in the page's history can cancel it.
 *
 * The form around the button keeps [data-signout]: its submit is what tells the rest of the page
 * to forget this phone (notifications, page copies, widgets). Those requests leave before this one,
 * while the session still exists.
 */
export async function signOutAndLeave() {
  forgetSavedSession();
  try {
    await fetch("/auth/signout", { method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(10_000) });
    await forgetOutbox();
  } catch {
    // Offline: the next screen tells the truth (still signed in), and the member can try again.
  }
  const app = typeof navigator !== "undefined" && navigator.userAgent.includes("PolitiqueApp");
  window.location.replace(app ? "/rejoindre" : "/");
}

/** Messages still waiting to leave (lib/dm-outbox.ts) belong to the account that wrote them. */
function forgetOutbox(): Promise<void> {
  return new Promise((ok) => {
    window.setTimeout(ok, 800);
    try {
      const r = indexedDB.deleteDatabase("pq-outbox");
      r.onsuccess = r.onerror = () => ok();
    } catch {
      ok();
    }
  });
}
