"use client";

import { useEffect } from "react";

/**
 * Messages that could not leave go out by themselves once the network is back, whatever screen is
 * open, as on WhatsApp (lib/dm-outbox.ts). An open conversation sends its own and shows it.
 */
export function OutboxSender({ viewerId }: { viewerId: string }) {
  useEffect(() => {
    let busy = false;
    const go = async () => {
      if (busy || !navigator.onLine || document.visibilityState !== "visible") return;
      busy = true;
      try {
        const { leavesAlone, openChats, sendKept, waiting } = await import("@/lib/dm-outbox");
        // One after the other, in the order they were written.
        for (const k of await waiting(viewerId)) {
          if (!leavesAlone(k) || openChats.has(k.conversation)) continue;
          const r = await sendKept(k);
          if (!r.ok && r.error === "network") break; // still no network: the next return tries again
        }
      } catch {
        // Its code could not be loaded: the network is not really back.
      } finally {
        busy = false;
      }
    };
    const kick = () => void go();
    // The screen the member opened comes first.
    const first = window.setTimeout(kick, 2500);
    // "Online" can come before the network really works.
    const id = window.setInterval(kick, 60_000);
    window.addEventListener("online", kick);
    document.addEventListener("visibilitychange", kick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
      window.removeEventListener("online", kick);
      document.removeEventListener("visibilitychange", kick);
    };
  }, [viewerId]);
  return null;
}
