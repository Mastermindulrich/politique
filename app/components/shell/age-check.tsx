"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { askAgeRange, hasApple } from "@/lib/apple";
import { recordAgeRange } from "@/lib/age-actions";

/**
 * In the iPhone app (1.0.1+, iOS 26), once per account on this phone and after the first-launch
 * setup, iOS is asked where the person stands against 16 and 18 (Declared Age Range): Apple shows
 * its own sheet, the person chooses to share or not, and no birth date ever reaches us from it.
 * Under 18, the server turns the protections on and the app asks the birth date if it has none
 * (/bienvenue); under 16, the account is closed there. Declined or unknown: nothing changes.
 */
const key = (id: string) => `age-check-v2:${id}`;
const oldKey = (id: string) => `age-check-v1:${id}`;

export function AgeCheck({ viewerId }: { viewerId: string }) {
  const router = useRouter();
  useEffect(() => {
    if (!hasApple()) return;
    let before: string | null = null;
    try {
      // After the setup screen (app-setup.tsx), never on top of it.
      if (localStorage.getItem(key(viewerId)) || !localStorage.getItem("app-setup-v1")) return;
      before = localStorage.getItem(oldKey(viewerId));
      // Adults, and those who chose not to share, are not asked a second time.
      if (before && before !== "minor") return;
    } catch {
      return;
    }
    const timer = setTimeout(async () => {
      const status = before === "minor" ? before : await askAgeRange();
      if (!status || status === "unsupported" || status === "error") return;
      const r = await recordAgeRange(status).catch(() => null);
      // Not recorded (no network): asked again at the next opening. Apple remembers the answer.
      if (!r?.ok) return;
      try {
        localStorage.setItem(key(viewerId), status);
      } catch {}
      if (status === "teen" || status === "minor" || status === "under16") router.refresh();
    }, 4000);
    return () => clearTimeout(timer);
  }, [viewerId, router]);
  return null;
}
