"use client";

import { useEffect } from "react";
import { pingActivity } from "@/lib/activity-actions";
import { nativePlatform } from "@/lib/native";

const EVERY = 4 * 60_000;
const KEY = "activity-ping";

/** Tells the server, at most every few minutes and only while the page is visible, that the member is here. */
export function ActivityPing() {
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState !== "visible") return;
      try {
        if (Date.now() - Number(localStorage.getItem(KEY) || 0) < EVERY) return;
        localStorage.setItem(KEY, String(Date.now()));
      } catch {
        // storage refused (private browsing): the interval below still keeps it rare
      }
      void pingActivity(nativePlatform() ?? "web").catch(() => undefined);
    };
    ping();
    const id = window.setInterval(ping, 60_000);
    document.addEventListener("visibilitychange", ping);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", ping);
    };
  }, []);
  return null;
}
