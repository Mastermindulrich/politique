"use client";

import { useEffect, useState } from "react";
import { askAgeRange, hasApple } from "@/lib/apple";
import { recordAgeRange } from "@/lib/age-actions";
import { signOutAndLeave } from "@/lib/sign-out";

/**
 * POLITIQUE is for people 18 and over. In the iPhone app (1.0.1+, iOS 26), once per account on
 * this phone and after the first-launch setup, iOS is asked whether the person is 18 or over
 * (Declared Age Range): Apple shows its own sheet, the person chooses to share or not, and no
 * birth date ever reaches us. Under 18: a screen explains the rule and offers to sign out.
 * Declined or unknown: nothing changes (the sign-up rules already ask for 18+).
 */
const key = (id: string) => `age-check-v1:${id}`;

export function AgeCheck({ viewerId, lang }: { viewerId: string; lang: "fr" | "en" }) {
  const [minor, setMinor] = useState(false);

  useEffect(() => {
    if (!hasApple()) return;
    try {
      // After the setup screen (app-setup.tsx), never on top of it.
      if (localStorage.getItem(key(viewerId)) || !localStorage.getItem("app-setup-v1")) return;
    } catch {
      return;
    }
    const timer = setTimeout(async () => {
      const status = await askAgeRange();
      if (!status || status === "unsupported" || status === "error") return;
      try {
        localStorage.setItem(key(viewerId), status);
      } catch {}
      await recordAgeRange(status).catch(() => null);
      if (status === "minor") setMinor(true);
    }, 4000);
    return () => clearTimeout(timer);
  }, [viewerId]);

  if (!minor) return null;
  const fr = lang === "fr";
  return (
    <div role="alertdialog" aria-modal="true" className="fixed inset-0 z-[90] flex items-center justify-center bg-ink/60 px-6">
      <div className="w-full max-w-sm rounded-3xl bg-surface p-6 text-center shadow-xl">
        <p className="font-display text-[20px] font-bold">{fr ? "Réservé aux 18 ans et plus" : "For people 18 and over"}</p>
        <p className="mt-2 text-[14.5px] leading-snug text-muted">
          {fr
            ? "D'après votre iPhone, vous avez moins de 18 ans. POLITIQUE s'adresse aux personnes en âge de voter : votre compte ne peut pas être utilisé."
            : "According to your iPhone, you are under 18. POLITIQUE is for people of voting age: your account cannot be used."}
        </p>
        {/* data-signout: the rest of the page forgets this phone first (notifications, widgets). */}
        <form data-signout onSubmit={(e) => { e.preventDefault(); void signOutAndLeave(); }}>
          <button type="submit" className="btn btn-primary mt-5 w-full justify-center">{fr ? "Se déconnecter" : "Sign out"}</button>
        </form>
      </div>
    </div>
  );
}
