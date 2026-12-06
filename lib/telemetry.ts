/**
 * Error reports and page counts, sent to PostHog (project "Default project", US). Loaded after the
 * page is idle, so it never slows the first screen; on Data Saver nothing loads at all.
 *
 * What is sent, and what never is (also in /confidentialite, §6):
 *  - JavaScript errors with their stack, the page path, the app platform and build;
 *  - page views, by path only: queries (?q= searches) and fragments are cut before sending;
 *  - the member's internal id once signed in (no name, e-mail, phone);
 *  - never: typed text (autocapture off), message contents, screen recordings (replay off).
 */
type PH = typeof import("posthog-js").default;

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY || "phc_upVM45xckrcutziVjbHxMfTJamqgqCLSASGDa6eDnnTp";
const HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";

let loading: Promise<PH | null> | null = null;
let pendingUser: string | null | undefined;

function cut(url: unknown) {
  if (typeof url !== "string") return url;
  try {
    const u = new URL(url);
    return u.origin + u.pathname;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

function platform() {
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean } }).Capacitor;
  return cap?.isNativePlatform?.() ? cap.getPlatform?.() ?? "app" : "web";
}

export function startTelemetry(): Promise<PH | null> {
  if (loading) return loading;
  if (typeof window === "undefined" || !KEY) return Promise.resolve(null);
  const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return Promise.resolve(null);
  loading = import("posthog-js")
    .then(({ default: posthog }) => {
      posthog.init(KEY, {
        api_host: HOST,
        defaults: "2025-05-24",
        autocapture: false,
        capture_pageview: "history_change",
        capture_pageleave: false,
        capture_exceptions: true,
        disable_session_recording: true,
        disable_surveys: true,
        person_profiles: "identified_only",
        mask_all_text: true,
        mask_all_element_attributes: true,
        persistence: "localStorage",
        before_send: (event) => {
          if (!event) return event;
          const p = event.properties ?? {};
          for (const k of ["$current_url", "$referrer", "$initial_current_url", "$prev_pageview_pathname"]) if (k in p) p[k] = cut(p[k]);
          delete p.$search_engine;
          delete p.$set_once;
          return event;
        },
      });
      posthog.register({ app: "politique", platform: platform() });
      if (pendingUser) posthog.identify(pendingUser);
      else if (pendingUser === null) posthog.reset();
      return posthog;
    })
    .catch(() => null);
  return loading;
}

/** Signed-in member's internal id (or null after sign-out). */
export function telemetryUser(id: string | null) {
  pendingUser = id;
  void loading?.then((ph) => {
    if (!ph) return;
    if (id) {
      if (ph.get_distinct_id() !== id) ph.identify(id);
    } else ph.reset();
  });
}

/** An error caught by React (error.tsx boundaries) rather than by the window. */
export function reportError(error: unknown, where: string) {
  void startTelemetry().then((ph) => ph?.captureException(error, { where }));
}
