"use client";

import { usePathname } from "next/navigation";
import type { Lang } from "@/lib/content";
import { GET_APP_KEY } from "@/lib/boot-prefs";

/** Pages people land on from a link or open first. Never a conversation, a form, a live or the settings. */
const ON = ["/accueil", "/explorer", "/elus", "/p", "/u", "/t", "/decouvertes", "/demarches", "/ma-commune", "/bibliotheque"];
const wanted = (path: string) => path === "/" || path === "/en" || ON.some((p) => path === p || path.startsWith(`${p}/`));

const copy = {
  fr: { ios: "Gratuit dans l'App Store", android: "Gratuit sur Google Play", get: "Obtenir", close: "Fermer", label: "Télécharger l'application" },
  en: { ios: "Free on the App Store", android: "Free on Google Play", get: "Get", close: "Close", label: "Download the app" },
};

/**
 * Hidden unless <html> carries `get-app` and this phone's mark (app/globals.css, ".get-app-bar").
 * Closed once, it stays away a month; closed twice, for good (lib/boot-prefs.ts reads the same note).
 */
export function GetAppBar({ os, href, lang }: { os: "ios" | "android"; href: string; lang: Lang }) {
  const path = usePathname();
  const t = copy[lang];
  if (!wanted(path)) return null;
  const close = () => {
    try {
      const n = Number((localStorage.getItem(GET_APP_KEY) ?? "").split(":")[0]) || 0;
      localStorage.setItem(GET_APP_KEY, `${n + 1}:${Date.now()}`);
    } catch {}
    document.documentElement.classList.remove("get-app");
  };
  return (
    <aside aria-label={t.label} data-os={os} className="get-app-bar items-center gap-3 border-b border-line bg-card py-2.5 pl-1 pr-4">
      <button type="button" onClick={close} aria-label={t.close} className="icon-btn -mr-2 flex-none text-muted">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" width={44} height={44} className="h-11 w-11 flex-none rounded-[10px]" />
      <p className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[15px] font-bold text-ink">POLITIQUE</span>
        <span className="mt-0.5 block text-[13px] text-muted">{t[os]}</span>
      </p>
      <a href={href} aria-label={`${t.get} POLITIQUE`} className="btn-primary btn-sm flex-none">{t.get}</a>
    </aside>
  );
}
