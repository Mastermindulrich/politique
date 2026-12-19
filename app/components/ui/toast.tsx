"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { haptic } from "@/lib/haptics";

export type ToastInput = {
  text: string;
  /** Optional link shown at the end of the strip ("Voir"). */
  action?: { label: string; href: string };
  /** Red strip for something that failed. */
  error?: boolean;
  ms?: number;
  /** A button that reloads the page (after a site update), labelled with this text. */
  reload?: string;
};

type Show = (t: ToastInput) => void;

const ToastContext = createContext<Show | null>(null);

/**
 * The short strip that confirms what just happened ("Ajouté aux signets", "Lien copié"). It floats
 * above the tab bar, clear of the home indicator, and goes by itself.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<(ToastInput & { id: number }) | null>(null);
  const [mounted, setMounted] = useState(false);
  const timer = useRef(0);

  useEffect(() => setMounted(true), []);

  const show = useCallback<Show>((t) => {
    window.clearTimeout(timer.current);
    setToast({ ...t, id: Date.now() });
    haptic(t.error ? "error" : "light");
    timer.current = window.setTimeout(() => setToast(null), t.ms ?? 2600);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <ToastContext.Provider value={show}>
      {children}
      {mounted &&
        toast &&
        createPortal(
          <div
            data-over-call
            className="toast-wrap toast-pop pointer-events-none fixed inset-x-0 z-[80] flex justify-center px-4"
            style={{ bottom: "calc(env(safe-area-inset-bottom) + 76px)" }}
          >
            <div
              role="status"
              className={`toast-strip pointer-events-auto flex max-w-[92vw] items-center gap-3 rounded-[22px] px-4 py-2.5 text-[14px] font-semibold leading-snug ${
                toast.error ? "toast-error bg-[#E5484D] text-white shadow-[0_8px_30px_-8px_rgba(0,0,0,0.5)]" : "glass-thick glass-float text-ink"
              }`}
            >
              {/* Two lines at most: a long message used to be cut to "Votre session a expiré. Re…". */}
              <span className="line-clamp-2 min-w-0">{toast.text}</span>
              {toast.action && (
                <Link
                  href={toast.action.href}
                  onClick={() => setToast(null)}
                  className="tap -my-1 flex-none rounded-full px-2 py-1 font-bold underline underline-offset-2"
                >
                  {toast.action.label}
                </Link>
              )}
              {toast.reload && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="tap -my-1 flex-none rounded-full px-2 py-1 font-bold underline underline-offset-2"
                >
                  {toast.reload}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}

/** Show a short confirmation. Outside the provider it simply does nothing. */
export function useToast(): Show {
  return useContext(ToastContext) ?? (() => {});
}
