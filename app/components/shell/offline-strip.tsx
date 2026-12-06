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
    const set = () => setOffline(!navigator.onLine);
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
  return (
    <div
      role="status"
      className="glass-float fade-in pointer-events-none fixed left-1/2 z-[90] -translate-x-1/2 rounded-full px-3.5 py-1.5 text-[13px] font-semibold text-ink"
      style={{ top: "calc(env(safe-area-inset-top) + 6px)" }}
    >
      {fr ? "Hors ligne · dernière version enregistrée" : "Offline · last saved version"}
    </div>
  );
}
