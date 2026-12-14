"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { isNativeApp, reportNative } from "@/lib/native";
import {
  NEW_OPENING_AFTER,
  OPEN_TOUR,
  OPEN_WHATS_NEW,
  SETUP_DONE,
  GUIDE_SCREENS,
  SETUP_KEY,
  WHATS_NEW,
  WHATS_NEW_KEY,
  accountTourKey,
  clearTourPlace,
  guideDone,
  guideDue,
  guideShown,
  guideUntouched,
  newOpening,
  openingUsed,
  replayForReviewer,
  takeOpening,
  tourPlace,
} from "@/lib/guide";
import { useCalls } from "../call/call-provider";

// Neither guide weighs anything until it opens: their films stay out of every page's first load.
const WhatsNew = dynamic(() => import("./whats-new"), { ssr: false });
const Tour = dynamic(() => import("./tour"), { ssr: false });

type Which = "news" | "tour";
type Open = { which: Which; auto: boolean; from?: number };

/**
 * A guide that breaks closes quietly instead of taking the page down with it (app/error.tsx would
 * replace the whole screen). When it broke because its code was replaced by a site update, the page
 * is loaded again once, and the tour picks up at the same step (lib/guide.ts tourPlace).
 */
class Quiet extends Component<{ children: ReactNode; onFail: (stale: boolean) => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error(error);
    this.props.onFail(/ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module/i.test(`${error?.name} ${error?.message}`));
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** The app's own build number, from the native shell. Boxed: a Capacitor plugin is a thenable. */
async function appBuild(): Promise<number> {
  try {
    const { registerPlugin } = await import("@capacitor/core");
    const box = { app: registerPlugin<{ getInfo: () => Promise<{ build: string }> }>("App") };
    const info = await box.app.getInfo();
    const n = Number.parseInt(info.build, 10);
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

/** Something already covers the screen (a sheet, a photo, a conversation, the setup screen). */
function covered(): boolean {
  const html = document.documentElement;
  if (html.classList.contains("overlay-open") || html.classList.contains("chat-open")) return true;
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
}

/**
 * Decides when a guide opens by itself, and shows it (see lib/guide.ts for the rules). Mounted
 * once for signed-in members, next to the first-launch setup screen.
 */
export function Guides({ lang, name, account, createdAt, acting = null }: { lang: "fr" | "en"; name: string; account: string; createdAt: string | null; acting?: import("@/lib/office-acting").Acting | null }) {
  // The member's own language, like every other screen (Ulrich, 2026-12-07: once chosen, a
  // language stays everywhere until the member changes it).
  const pathname = usePathname();
  const calls = useCalls();
  const [open, setOpen] = useState<Open | null>(null);
  // Each account has its own tour record on this device (lib/guide.ts accountTourKey).
  const [tourKey] = useState(() => (typeof window === "undefined" ? "" : accountTourKey(account, createdAt)));
  const state = useRef({ open: false, path: pathname, busy: false });
  state.current.open = Boolean(open);
  state.current.path = pathname;
  state.current.busy = calls.busy;

  // A tour cut short by a page reload (a site update while touring) comes back at the same step.
  useEffect(() => {
    const p = tourPlace();
    if (p) setOpen({ which: "tour", auto: p.auto, from: p.at });
  }, []);

  // Asked for by hand: Paramètres > Aide, and the last story ("Faire la visite guidée").
  useEffect(() => {
    const news = () => setOpen({ which: "news", auto: false });
    const tour = () => setOpen({ which: "tour", auto: false });
    window.addEventListener(OPEN_WHATS_NEW, news);
    window.addEventListener(OPEN_TOUR, tour);
    return () => {
      window.removeEventListener(OPEN_WHATS_NEW, news);
      window.removeEventListener(OPEN_TOUR, tour);
    };
  }, []);

  // By itself: once per opening of the app, on the home screen, when nothing else is in the way.
  const consider = useCallback(async () => {
    const s = state.current;
    const clear = () => !s.open && !s.busy && GUIDE_SCREENS.includes(s.path) && !document.hidden && !covered();
    if (!clear() || openingUsed(account)) return;
    const native = isNativeApp();
    // The setup screen comes first on a new install, and tells us when it is done.
    if (native) {
      try {
        if (!localStorage.getItem(SETUP_KEY)) return;
      } catch {
        return;
      }
    }
    let which: Which | null = null;
    // An account's first opening is the tour's: a new account (or a new install) is welcomed with
    // the tour, the stories wait for a later opening.
    const firstForAccount = guideUntouched(tourKey);
    if (native && !firstForAccount && guideDue(WHATS_NEW_KEY) && (await appBuild()) >= WHATS_NEW.minBuild) which = "news";
    if (!which && guideDue(tourKey)) which = "tour";
    if (!which || !clear() || openingUsed(account)) return;
    takeOpening(account);
    const key = which === "news" ? WHATS_NEW_KEY : tourKey;
    reportNative("guide", { guide: which, event: "auto", opening: guideShown(key) });
    setOpen({ which, auto: true });
  }, [account, tourKey]);

  useEffect(() => {
    // The review account just signed in: both guides are offered again (lib/guide.ts).
    replayForReviewer(tourKey, account);
    // A phone that has never been set up is a new install: nothing is "new" for it, so the
    // stories are put away and the tour does the welcoming.
    try {
      if (isNativeApp() && !localStorage.getItem(SETUP_KEY) && guideUntouched(WHATS_NEW_KEY)) guideDone(WHATS_NEW_KEY, "fresh");
    } catch {}
    let timer = 0;
    const soon = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void consider(), ms);
    };
    const onSetup = () => soon(700);
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) return void (hiddenAt = Date.now());
      // Back after a long while counts as a new opening, even if the phone kept the app alive.
      if (hiddenAt && Date.now() - hiddenAt > NEW_OPENING_AFTER) {
        newOpening(account);
        soon(900);
      }
    };
    window.addEventListener(SETUP_DONE, onSetup);
    document.addEventListener("visibilitychange", onVis);
    // The home screen paints and settles first; the guide is not what the app opens on.
    if (GUIDE_SCREENS.includes(pathname)) soon(1500);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(SETUP_DONE, onSetup);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [account, tourKey, consider, pathname]);

  // A call wins over a guide: the guide steps aside and stays available.
  useEffect(() => {
    if (calls.busy) {
      clearTourPlace();
      setOpen(null);
    }
  }, [calls.busy]);

  if (!open) return null;

  const finish = (which: Which, auto: boolean) => (why: "done" | "skip" | "never", at: number, of?: number) => {
    const key = which === "news" ? WHATS_NEW_KEY : tourKey;
    // Reaching the end, or "Ne plus afficher", settles it. "Passer" leaves it for the next opening.
    if (why === "done") guideDone(key, "end");
    else if (why === "never") guideDone(key, "never");
    if (which === "tour") clearTourPlace();
    reportNative("guide", { guide: which, event: why, at, of, auto });
    setOpen(null);
  };

  const failed = (which: Which) => (stale: boolean) => {
    reportNative("guide", { guide: which, event: stale ? "stale-reload" : "error" });
    if (stale) {
      try {
        const key = "pq-guide-reloaded";
        if (Date.now() - Number(sessionStorage.getItem(key) || 0) > 60_000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {}
    }
    clearTourPlace();
    setOpen(null);
  };

  if (open.which === "news") {
    return (
      <Quiet key="news" onFail={failed("news")}>
      <WhatsNew
        lang={lang}
        name={name}
        auto={open.auto}
        onClose={finish("news", open.auto)}
        onTour={() => {
          guideDone(WHATS_NEW_KEY, "end");
          reportNative("guide", { guide: "news", event: "to-tour", auto: open.auto });
          setOpen({ which: "tour", auto: false });
        }}
      />
      </Quiet>
    );
  }
  return (
    <Quiet key="tour" onFail={failed("tour")}>
      <Tour lang={lang} name={name} auto={open.auto} from={open.from} onClose={finish("tour", open.auto)} />
    </Quiet>
  );
}
