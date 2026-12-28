"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { haptic } from "@/lib/haptics";

const KEY = "nav-depth";

/** How many screens deep this visit has gone. */
export function navDepth(): number {
  try {
    return Number(sessionStorage.getItem(KEY) || 0);
  } catch {
    return 0;
  }
}

function setDepth(n: number) {
  try {
    sessionStorage.setItem(KEY, String(Math.max(0, n)));
  } catch {}
}

/**
 * Counts the screens opened since the app was launched. `history.length` cannot be used for this:
 * it counts pages visited before the app opened, and is 1 after a cold start from a link.
 */
export function NavDepth() {
  const pathname = usePathname();
  useEffect(() => {
    setDepth(navDepth() + 1);
  }, [pathname]);
  return null;
}

/** The page named by the back arrow on screen, if there is one (see `goBack`). */
let target: string | null = null;
export const backTarget = () => target;

let beforeBack: (() => void) | null = null;
/** Called just before the back arrow changes the screen (edge-back.tsx draws the move). */
export const onGoingBack = (run: () => void) => void (beforeBack = run);

/**
 * One screen back, the same way the back arrow and the swipe from the edge both go: a real back
 * inside a visit, or, when there is nothing behind (a notification or a shared link opened this
 * screen first), the page the screen's back arrow names, else the home page.
 */
export function goBack(router: { back: () => void; replace: (href: string) => void }, to?: string) {
  if (navDepth() > 1 && history.length > 1) {
    setDepth(navDepth() - 2); // the move back counts one of its own
    router.back();
  } else router.replace(to ?? target ?? "/accueil");
}

/**
 * The back arrow of a screen. Inside a visit it is a real back: the screen behind comes back
 * exactly as it was left, at the same place in the page. Only when there is nothing behind (a
 * notification or a shared link opened this screen first) does it go to the page named by `to`.
 */
export function BackButton({
  to,
  label,
  className = "icon-btn -ml-2 mr-1 text-ink",
  children,
}: {
  to: string;
  label: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  useEffect(() => {
    target = to;
    return () => {
      if (target === to) target = null;
    };
  }, [to]);
  return (
    <button
      type="button"
      aria-label={label}
      className={className}
      onClick={() => {
        haptic("light");
        beforeBack?.();
        goBack(router, to);
      }}
    >
      {children ?? (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 5 8 12l7 7" />
        </svg>
      )}
    </button>
  );
}
