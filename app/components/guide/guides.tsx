"use client";

import dynamic from "next/dynamic";
import { CallFx } from "./call-fx";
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
  OFFICE_TOUR_KEY,
  TEAM_TOUR_KEY,
  accountTourKey,
  tourVariantOf,
  type GuideOffice,
  type TourAsk,
  type TourVariant,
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
import { useCalls } from "../call/call-context";
import { guideOffices } from "@/lib/office-actions";

// Neither guide weighs anything until it opens: their films stay out of every page's first load.
const loadWhatsNew = () => import("./whats-new");
const loadTour = () => import("./tour");
const WhatsNew = dynamic(loadWhatsNew, { ssr: false });
const Tour = dynamic(loadTour, { ssr: false });

/** False in the app builds that run calls themselves, without video effects. */
const callsHaveEffects = () => import("@/lib/native-rtc").then(async (m) => !(await m.nativeRtcAvailable()) || (await m.nativeEffectsAvailable())).catch(() => true);

type Which = "news" | "tour";
type Open = { which: Which; auto: boolean; from?: number; variant?: TourVariant; office?: GuideOffice | null };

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
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return true;
  // Writing in the box of the home page itself (a computer): the tour does not land on the words.
  const f = document.activeElement as HTMLTextAreaElement | HTMLInputElement | null;
  return Boolean(f && (f.isContentEditable || /^(TEXTAREA|INPUT)$/.test(f.tagName))) || Array.from(document.querySelectorAll("textarea")).some((x) => x.value.trim() && x.offsetParent);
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
  const [callFx, setCallFx] = useState(true);
  useEffect(() => {
    if (isNativeApp()) void callsHaveEffects().then(setCallFx);
  }, []);
  // Each account has its own tour record on this device (lib/guide.ts accountTourKey).
  const [tourKey] = useState(() => (typeof window === "undefined" ? "" : accountTourKey(account, createdAt)));
  // The office accounts' tours (office-tour.tsx), each with its own record for this account.
  const officeKey = `${OFFICE_TOUR_KEY}:${account}`;
  const teamKey = `${TEAM_TOUR_KEY}:${account}`;
  const keyOf = (o: Open) => (o.which === "news" ? WHATS_NEW_KEY : o.variant === "office" ? officeKey : o.variant === "team" ? teamKey : tourKey);
  // The offices this account has a tour for: asked once, when a guide is about to open.
  const offices = useRef<GuideOffice[] | null>(null);
  const loadOffices = useCallback(async (fresh = false) => {
    if (fresh || !offices.current) offices.current = await guideOffices().catch(() => []);
    return offices.current;
  }, []);
  /** The office a tour is about: the one being acted for first, then the one asked for. */
  const officeFor = useCallback(
    async (variant: TourVariant, officialId?: string) => {
      const find = (list: GuideOffice[]) => {
        const fits = list.filter((o) => tourVariantOf(o.role) === variant);
        return fits.find((o) => o.officialId === officialId) ?? fits.find((o) => o.officialId === acting?.officialId) ?? (officialId ? undefined : fits[0]);
      };
      return find(await loadOffices()) ?? find(await loadOffices(true)) ?? null;
    },
    [acting?.officialId, loadOffices],
  );
  const state = useRef({ open: false, path: pathname, busy: false });
  state.current.open = Boolean(open);
  state.current.path = pathname;
  state.current.busy = calls.busy;

  // A tour cut short by a page reload (a site update while touring) comes back at the same step.
  useEffect(() => {
    const p = tourPlace();
    if (!p) return;
    if (p.v === "office" || p.v === "team") {
      void officeFor(p.v, p.o).then((office) => office && setOpen({ which: "tour", auto: p.auto, from: p.at, variant: p.v, office }));
    } else setOpen({ which: "tour", auto: p.auto, from: p.at });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Asked for by hand: Paramètres > Aide, and the last story ("Faire la visite guidée").
  useEffect(() => {
    const news = () => setOpen({ which: "news", auto: false });
    const tour = (e: Event) => {
      const ask = ((e as CustomEvent<TourAsk>).detail ?? {}) as TourAsk;
      if (ask.variant === "office" || ask.variant === "team") {
        const v = ask.variant;
        void officeFor(v, ask.officialId).then((office) => setOpen(office ? { which: "tour", auto: false, variant: v, office } : { which: "tour", auto: false }));
      } else setOpen({ which: "tour", auto: false });
    };
    window.addEventListener(OPEN_WHATS_NEW, news);
    window.addEventListener(OPEN_TOUR, tour);
    return () => {
      window.removeEventListener(OPEN_WHATS_NEW, news);
      window.removeEventListener(OPEN_TOUR, tour);
    };
  }, [officeFor]);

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
    let next: Open | null = null;
    // An office account, its holder or a team member: their own guide comes first, so the office
    // is handled properly from the start (Ulrich, 2026-12-14).
    if (guideDue(officeKey) || guideDue(teamKey)) {
      const list = await loadOffices();
      for (const v of ["office", "team"] as const) {
        if (next || !guideDue(v === "office" ? officeKey : teamKey)) continue;
        const office = list.find((o) => tourVariantOf(o.role) === v && o.officialId === acting?.officialId) ?? list.find((o) => tourVariantOf(o.role) === v);
        if (office) next = { which: "tour", auto: true, variant: v, office };
      }
    }
    // An account's first opening is the tour's: a new account (or a new install) is welcomed with
    // the tour, the stories wait for a later opening.
    const firstForAccount = guideUntouched(tourKey);
    if (!next && native && !firstForAccount && guideDue(WHATS_NEW_KEY) && (await appBuild()) >= WHATS_NEW.minBuild) next = { which: "news", auto: true };
    if (!next && guideDue(tourKey)) next = { which: "tour", auto: true };
    if (!next) return;
    // Its code comes first: on a slow connection the download takes seconds, and the guide would
    // land on top of the post the member started writing meanwhile. No code, no guide this time.
    const ready = await (next.which === "news" ? loadWhatsNew() : loadTour()).then(() => true, () => false);
    if (!ready || !clear() || openingUsed(account)) return;
    takeOpening(account);
    reportNative("guide", { guide: next.which, variant: next.variant, event: "auto", opening: guideShown(keyOf(next)) });
    setOpen(next);
  }, [account, tourKey, officeKey, teamKey, acting?.officialId, loadOffices]); // eslint-disable-line react-hooks/exhaustive-deps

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
    const key = keyOf(open);
    // Reaching the end, or "Ne plus afficher", settles it. "Passer" leaves it for the next opening.
    if (why === "done") guideDone(key, "end");
    else if (why === "never") guideDone(key, "never");
    if (which === "tour") clearTourPlace();
    reportNative("guide", { guide: which, variant: open.variant, event: why, at, of, auto });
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
      <CallFx.Provider value={callFx}>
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
      </CallFx.Provider>
      </Quiet>
    );
  }
  return (
    <Quiet key="tour" onFail={failed("tour")}>
      <CallFx.Provider value={callFx}>
      <Tour key={`${open.variant ?? "citizen"}:${open.office?.officialId ?? ""}`} lang={lang} name={name} auto={open.auto} from={open.from} variant={open.variant} office={open.office ?? null} acting={acting?.officialId ?? null} onClose={finish("tour", open.auto)} />
      </CallFx.Provider>
    </Quiet>
  );
}
