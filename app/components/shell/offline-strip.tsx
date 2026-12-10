"use client";

import { useEffect, useState } from "react";

/**
 * A slim strip under the status bar while the phone has no network. In the apps, the page on screen
 * may then be the copy saved the last time it was opened (public/sw.js, "Offline"), so the member
 * knows why it does not move. Goes by itself when the network is back.
 */
export function OfflineStrip() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    // The offline screen of public/sw.js reads the language from here, so it matches the site's.
    const remember = () => {
      if (typeof caches === "undefined") return;
      const lang = document.documentElement.lang === "en" ? "en" : "fr";
      void caches.open("pq-meta-v1").then((c) => c.put("/__lang", new Response(lang))).catch(() => {});
    };
    const set = () => {
      setOffline(!navigator.onLine);
      remember();
    };
    set();
    window.addEventListener("online", set);
    window.addEventListener("offline", set);
    return () => {
      window.removeEventListener("online", set);
      window.removeEventListener("offline", set);
    };
  }, []);
  if (!offline) return null;
  const fr = document.documentElement.lang !== "en";
  // Only the apps keep copies of pages (public/sw.js); on the website "last saved version" was not true.
  const app = document.documentElement.classList.contains("in-app");
  return (
    <div
      role="status"
      className="offline-strip glass-float fade-in pointer-events-none fixed left-1/2 z-[90] -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[13px] font-semibold text-ink"
      style={{ top: "calc(env(safe-area-inset-top) + 6px)" }}
    >
      {app ? (fr ? "Hors ligne · dernière version enregistrée" : "Offline · last saved version") : fr ? "Hors ligne · pas de connexion" : "Offline · no connection"}
    </div>
  );
}
