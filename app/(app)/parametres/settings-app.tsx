"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { haptic } from "@/lib/haptics";

/**
 * Settings as a phone presents them: a short list of topics, and each topic its own screen. A
 * screen is reached by its #anchor, so links from elsewhere (/parametres#vote,
 * /parametres#verification, /parametres#notifications) open it directly, and the phone's back
 * gesture or the browser's back button returns to the list.
 */

/** `parent`: a screen inside another one (Notifications > Pharmacies): back returns there. */
export type Panel = { id: string; title: string; content: React.ReactNode; parent?: string };

/** Older anchors, from before the settings were split into screens, still land somewhere sensible. */
const ALIASES: Record<string, string> = { langue: "affichage", preferences: "affichage", messages: "confidentialite", comptes: "bloques", securite: "compte" };

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  window.addEventListener("popstate", cb);
  return () => {
    window.removeEventListener("hashchange", cb);
    window.removeEventListener("popstate", cb);
  };
}
const readHash = () => decodeURIComponent(window.location.hash.slice(1));

/**
 * Runs before the page is painted, ahead of React: when the address already names a screen, the
 * list is not flashed first. React takes over as soon as it starts (and removes the marker).
 */
const EARLY = `(function(){try{var h=decodeURIComponent(location.hash.slice(1));var a=${JSON.stringify(ALIASES)};h=a[h]||h;if(h)document.documentElement.setAttribute("data-settings",h)}catch(e){}})()`;

const useIso = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function SettingsApp({ title, index, panels }: { title: string; index: React.ReactNode; panels: Panel[] }) {
  const raw = useSyncExternalStore(subscribe, readHash, () => "");
  const wanted = ALIASES[raw] ?? raw;
  const current = panels.find((p) => p.id === wanted) ?? null;

  useIso(() => {
    document.documentElement.removeAttribute("data-settings");
  }, []);

  // Every screen opens at its top, the way a new page does.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [current?.id]);

  const closePanel = () => {
    haptic("light");
    // Opened from the list (or from its parent screen): going back is the same step the phone's back gesture takes.
    if (window.history.state?.settingsFromList) return window.history.back();
    const up = current?.parent ? `#${current.parent}` : "";
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + up);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  // Mark the history entry a row creates, so "back" on the screen it opens can pop it.
  const onRowCapture = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a[href^='#']");
    if (!a) return;
    const id = a.getAttribute("href")!.slice(1);
    if (!panels.some((p) => p.id === (ALIASES[id] ?? id))) return;
    e.preventDefault();
    window.history.pushState({ ...(window.history.state ?? {}), settingsFromList: true }, "", `#${id}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  };

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: EARLY }} />
      <style>{`html[data-settings] [data-settings-index]{display:none}${panels.map((p) => `html[data-settings="${p.id}"] [data-settings-panel="${p.id}"]{display:block!important}`).join("")}`}</style>

      <div data-settings-index hidden={Boolean(current)}>
        <div onClickCapture={onRowCapture}>
          {index}
        </div>
      </div>

      {panels.map((p) => (
        <section key={p.id} data-settings-panel={p.id} hidden={current?.id !== p.id} aria-labelledby={`settings-${p.id}-title`} className="pb-10" onClickCapture={onRowCapture}>
          <div className="bar sticky top-0 z-30 border-b">
            <div className="flex min-h-[54px] items-center gap-2 px-4 py-1.5">
              <button
                type="button"
                onClick={closePanel}
                aria-label={(p.parent && panels.find((x) => x.id === p.parent)?.title) || title}
                className="tap relative -ml-2 mr-1 flex h-9 w-9 flex-none items-center justify-center rounded-full text-ink before:absolute before:-inset-1 before:content-[''] press"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></svg>
              </button>
              <div className="min-w-0 flex-1">
                <h1 id={`settings-${p.id}-title`} className="truncate font-display text-[19px] font-bold leading-tight tracking-[-0.01em]">{p.title}</h1>
                <p className="truncate text-[13px] leading-tight text-muted">{(p.parent && panels.find((x) => x.id === p.parent)?.title) || title}</p>
              </div>
            </div>
          </div>
          {p.content}
        </section>
      ))}
    </>
  );
}
