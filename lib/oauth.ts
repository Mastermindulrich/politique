"use client";
// "Continue with Google / Apple" (2026-12-06), next to the e-mail code, which stays.
//
// On the website the browser goes to Google or Apple and comes back to /auth/confirm with a
// one-time code; Supabase checks it against the secret it left in a cookie (PKCE).
// In the iPhone and Android apps, Google refuses to sign in inside an app's web view, so the
// page asks the app (native plugin "PolitiqueAuth") to open a secure system sign-in sheet; the
// sheet comes back to com.politiqueci.app://auth?code=…, and the page then finishes on
// /auth/confirm exactly as on the website. App builds without that plugin show no buttons.

import { supabaseBrowser } from "./supabase/client";

export type Provider = "google" | "apple";

const APP_SCHEME = "com.politiqueci.app";

type AuthPlugin = { start(o: { url: string; scheme: string }): Promise<{ url: string }> };
type CapGlobal = { isNativePlatform?: () => boolean; isPluginAvailable?: (n: string) => boolean; getPlatform?: () => string };

function cap(): CapGlobal | null {
  return typeof window === "undefined" ? null : ((window as unknown as { Capacitor?: CapGlobal }).Capacitor ?? null);
}

/** Inside the POLITIQUE app (iPhone or Android). */
export function inApp() {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("PolitiqueApp");
}

/** The app build can open the system sign-in sheet (builds from December 2026 on). */
export function appCanSignIn() {
  const c = cap();
  return Boolean(c?.isNativePlatform?.() && c.isPluginAvailable?.("PolitiqueAuth"));
}

/**
 * Google blocks its sign-in inside other apps' built-in browsers (Facebook, Instagram, TikTok,
 * Snapchat, LinkedIn, Android web views...). There the button would only show Google's
 * "disallowed_useragent" error, so it is hidden and people are told to open the page in their
 * browser, or to use the e-mail code.
 */
export function embeddedBrowser() {
  if (typeof navigator === "undefined" || inApp()) return false;
  const ua = navigator.userAgent;
  return /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Snapchat|TikTok|musical_ly|BytedanceWebview|LinkedInApp|Line\/|MicroMessenger|; wv\)/i.test(ua);
}

/** Which providers this screen can offer right now, given what the server switched on. */
export function usableProviders(enabled: Provider[]): Provider[] {
  if (inApp() && !appCanSignIn()) return [];
  return enabled.filter((p) => !(p === "google" && embeddedBrowser()));
}

function confirmPath(next: string, mode: Mode, provider: Provider) {
  // p=: which provider answered, so the Apple token can be kept for revoking at account deletion.
  return `/auth/confirm?via=${mode === "link" ? "link" : "oauth"}&p=${provider}&next=${encodeURIComponent(next)}`;
}

/** "signin": log in or create an account. "link": attach Google/Apple to the account already signed in. */
export type Mode = "signin" | "link";

/**
 * Starts the sign-in. On the website the page leaves for Google/Apple (the promise never
 * resolves). In the app it resolves once the person is back: "cancelled" when they closed the
 * sheet, otherwise the page is already on its way to /auth/confirm.
 */
export async function startOAuth(provider: Provider, next: string, mode: Mode = "signin"): Promise<"redirecting" | "cancelled" | "failed"> {
  const supabase = supabaseBrowser();
  const app = inApp();
  if (app && !appCanSignIn()) return "failed";
  const redirectTo = app ? `${APP_SCHEME}://auth?mode=${mode}&next=${encodeURIComponent(next)}` : `${window.location.origin}${confirmPath(next, mode, provider)}`;
  const options = {
    redirectTo,
    skipBrowserRedirect: app,
    // Lets people with several Google accounts pick the right one every time.
    queryParams: provider === "google" ? { prompt: "select_account" } : undefined,
  };
  // Linking keeps the person in their current account: Supabase adds Google/Apple as a second way
  // in (needs "Allow manual linking" in Supabase, Authentication > Sign In / Providers).
  const { data, error } = mode === "link" ? await supabase.auth.linkIdentity({ provider, options }) : await supabase.auth.signInWithOAuth({ provider, options });
  if (error || !data?.url) return "failed";
  if (!app) return "redirecting";

  // Boxed: a Capacitor plugin proxy must never be returned from an async function (it is a
  // "thenable" and the promise would wait forever).
  const { registerPlugin } = await import("@capacitor/core");
  const box = { P: registerPlugin<AuthPlugin>("PolitiqueAuth") };
  let back: string;
  try {
    back = (await box.P.start({ url: await sheetAddress(data.url), scheme: APP_SCHEME })).url;
  } catch (e) {
    return /cancel/i.test(String((e as { message?: string })?.message ?? e)) ? "cancelled" : "failed";
  }
  const params = readParams(back);
  const code = params.get("code");
  if (!code) {
    if (params.get("error") === "access_denied") return "cancelled";
    // Let the site explain other refusals (e.g. "already linked to another account").
    const why = new URLSearchParams();
    for (const k of ["error", "error_code", "error_description"]) { const v = params.get(k); if (v) why.set(k, v); }
    window.location.assign(`${confirmPath(next, mode, provider)}&${why.toString()}`);
    return "redirecting";
  }
  window.location.assign(`${confirmPath(next, mode, provider)}&code=${encodeURIComponent(code)}`);
  return "redirecting";
}

/**
 * Where the app's sign-in sheet opens. iOS names that page's domain in its "POLITIQUE wants to
 * use … to sign in" question, so it should be Google's or Apple's own page (google.com,
 * apple.com), not the database's address that only redirects there. The site follows that
 * redirect for us (app/auth/start); if it cannot, the sheet starts on www.politique-ci.com.
 */
async function sheetAddress(url: string): Promise<string> {
  try {
    const res = await fetch("/auth/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: url }),
      signal: AbortSignal.timeout(8000),
    });
    const direct = res.ok ? ((await res.json()) as { url?: string | null }).url : null;
    if (direct) return direct;
  } catch {
    // Offline or slow: fall through.
  }
  return `${window.location.origin}/auth/start?to=${encodeURIComponent(url)}`;
}

/** Query and fragment parameters of the URL the sign-in sheet came back with. */
export function readParams(url: string) {
  const out = new URLSearchParams();
  const q = url.indexOf("?");
  const h = url.indexOf("#");
  const query = q >= 0 ? url.slice(q + 1, h > q ? h : undefined) : "";
  const hash = h >= 0 ? url.slice(h + 1) : "";
  for (const part of [query, hash]) new URLSearchParams(part).forEach((v, k) => { if (!out.has(k)) out.set(k, v); });
  return out;
}
