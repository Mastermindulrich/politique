"use client";

import { usePathname } from "next/navigation";

const TITLES: Record<string, { fr: string; en: string }> = {
  "/regles": { fr: "Règles", en: "Rules" },
  "/jeunes": { fr: "Jeunes et parents", en: "Teens and parents" },
  "/confidentialite": { fr: "Confidentialité", en: "Privacy" },
};

/**
 * Inside the app the bar names the page, the way every other screen's bar does. On the website the
 * document's own heading and the text nav already say it, so nothing is added there.
 */
export function PageTitle({ lang }: { lang: "fr" | "en" }) {
  const path = usePathname();
  const title = TITLES[path ?? ""];
  if (!title) return null;
  return <span className="ml-2 hidden min-w-0 truncate text-[17px] font-bold tracking-[-0.01em] [html.in-app_&]:block">{title[lang]}</span>;
}
