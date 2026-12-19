"use client";

/**
 * The apps keep the member's sign-in in the phone's own safe (iPhone Keychain, Android Keystore:
 * plugin "PolitiqueVault"), the way native apps do, so losing the web view's cookies no longer
 * signs anyone out.
 *
 * - Every launch and every return to the app: the current refresh token is copied there (the
 *   server may have refreshed it in the cookie, so the copy follows the cookie, not only the
 *   browser client's own refreshes).
 * - A page that wakes up with no session (cookies cleared by iOS under storage pressure, a web
 *   view reset): the saved token signs the member back in, once per launch, and the page they
 *   were going to opens.
 * - Signing out (form[data-signout], lib/sign-out.ts) and a session the server ended erase it.
 *
 * Builds without the plugin, and the website, do nothing here.
 */

import { nativePlatform } from "./native";
import { browserClient } from "./supabase/lazy";

type Handle = { remove: () => Promise<void> };
type Vault = {
  get: (o: { key: "session" }) => Promise<{ value?: string }>;
  set: (o: { key: "session"; value: string }) => Promise<void>;
  clear: (o: { key: "session" }) => Promise<void>;
  addListener?: (e: string, cb: () => void) => Promise<Handle>;
};

const TRIED = "pq-session-restore";

// Boxed: a Capacitor plugin is a thenable Proxy (see lib/native-call.ts).
let cached: Promise<{ v: Vault } | null> | null = null;
function vault(): Promise<{ v: Vault } | null> {
  if (!nativePlatform()) return Promise.resolve(null);
  cached ??= import("@capacitor/core")
    .then(({ Capacitor, registerPlugin }) => (Capacitor.isPluginAvailable("PolitiqueVault") ? { v: registerPlugin<Vault>("PolitiqueVault") } : null))
    .catch(() => null);
  return cached;
}

/** Signing out on this phone: the saved sign-in goes first, before the session ends. */
export function forgetSavedSession() {
  void vault().then((b) => b?.v.clear({ key: "session" }).catch(() => {}));
}

/** Where to go after a silent sign-in: the page the member was sent away from, if it is ours. */
function nextPath(): string {
  try {
    const u = new URL(window.location.href);
    const next = u.searchParams.get("next");
    if (next && next.startsWith("/") && !next.startsWith("//")) return next;
    if (/^\/(rejoindre|connexion|inscription)(\/|$)/.test(u.pathname)) return "/accueil";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/accueil";
  }
}

/** Starts keeping the session. Returns a cleanup function. */
export async function keepSession(): Promise<() => void> {
  const box = await vault();
  if (!box) return () => {};
  const v = box.v;
  const client = await browserClient();

  const sync = async () => {
    const { data } = await client.auth.getSession().catch(() => ({ data: { session: null } }));
    const token = data.session?.refresh_token;
    if (token) await v.set({ key: "session", value: token }).catch(() => {});
    return Boolean(data.session);
  };

  const signedIn = await sync();
  if (!signedIn) {
    let tried = false;
    try {
      tried = sessionStorage.getItem(TRIED) === "1";
      sessionStorage.setItem(TRIED, "1");
    } catch {}
    const saved = tried ? undefined : (await v.get({ key: "session" }).catch(() => ({ value: undefined }))).value;
    if (saved) {
      const { data, error } = await client.auth.refreshSession({ refresh_token: saved }).catch((e: Error) => ({ data: { session: null }, error: e }));
      if (data.session) {
        await v.set({ key: "session", value: data.session.refresh_token }).catch(() => {});
        window.location.replace(nextPath());
        return () => {};
      }
      // The server ended that session (signed out elsewhere, account deleted): forget it.
      if (error && /invalid|not found|already used|revoked/i.test(String((error as Error).message || ""))) await v.clear({ key: "session" }).catch(() => {});
    }
  }

  const { data } = client.auth.onAuthStateChange((event: string, session: { refresh_token?: string } | null) => {
    if (event === "SIGNED_OUT") void v.clear({ key: "session" }).catch(() => {});
    else if (session?.refresh_token) void v.set({ key: "session", value: session.refresh_token }).catch(() => {});
  });
  const onVisible = () => {
    if (document.visibilityState === "visible") void sync();
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    data.subscription.unsubscribe();
    document.removeEventListener("visibilitychange", onVisible);
  };
}
