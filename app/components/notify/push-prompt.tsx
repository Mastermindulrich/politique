"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import type { Lang } from "@/lib/notify";
import { isNativeApp } from "@/lib/native";
import { enablePush, pushState, type PushState } from "@/lib/push-client";
import { I } from "../ui/icons";

const KEY = "push-prompt-dismissed";
const WAIT_DAYS = 14;

const copy = {
  fr: {
    title: "Ne manquez aucun message",
    body: "Recevez une notification sur cet appareil quand on vous écrit, vous répond ou quand vos élus publient.",
    enable: "Activer",
    later: "Plus tard",
  },
  en: {
    title: "Never miss a message",
    body: "Get a notification on this device when someone writes to you, replies, or when your officials post.",
    enable: "Turn on",
    later: "Not now",
  },
};

function dismissedRecently() {
  try {
    const at = Number(localStorage.getItem(KEY) || 0);
    return Date.now() - at < WAIT_DAYS * 86400000;
  } catch {
    return false;
  }
}

/** A gentle ask (never the browser's prompt on page load): shown a few seconds in, at most every two weeks. */
export function PushPrompt({ lang }: { lang: Lang }) {
  const t = copy[lang];
  const pathname = usePathname();
  const [state, setState] = useState<PushState | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Inside the app the operating system is asked directly on first launch (lib/native.ts), so
    // this card would be a second ask on top of it.
    if (isNativeApp()) return;
    if (dismissedRecently()) return;
    const timer = window.setTimeout(async () => {
      const s = await pushState();
      setState(s);
      // On iPhone, notifications come through the POLITIQUE app (Ulrich, 2026-12-05): no more
      // "add to Home Screen" card, only the ask on browsers that can take notifications themselves.
      if (s === "default") setOpen(true);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, []);

  if (!open || !state || pathname.startsWith("/parametres") || pathname.startsWith("/messages/")) return null;

  const close = () => {
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch {}
    setOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-label={t.title}
      className="sheet-up fixed inset-x-3 z-[55] rounded-2xl border border-line bg-card p-4 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.35)] sm:inset-x-auto sm:bottom-6 sm:left-6 sm:w-[380px]"
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 74px)" }}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green/10 text-green-deep">
          <I.bell className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-bold">{t.title}</p>
          <p className="mt-0.5 text-[14px] leading-snug text-muted">{t.body}</p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="btn-primary btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const s = await enablePush().catch(() => "off" as PushState);
                setBusy(false);
                setState(s);
                if (s !== "default") close();
              }}
            >
              {t.enable}
            </button>
            <button type="button" className="btn-ghost btn-sm" onClick={close}>{t.later}</button>
          </div>
        </div>
        <button type="button" onClick={close} aria-label={lang === "fr" ? "Fermer" : "Close"} className="icon-btn -mr-1 -mt-1 flex-none">
          <I.x className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
