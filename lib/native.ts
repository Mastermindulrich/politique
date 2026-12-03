"use client";

/**
 * The POLITIQUE Android and iOS apps (folder `mobile/`, Capacitor) open this site in a
 * native WebView. Capacitor injects `window.Capacitor` into our pages, which lets the site
 * reach native push (FCM on Android, APNs on iPhone) instead of Web Push.
 *
 * A native device is stored in `push_subscriptions` like a browser, with a recognisable
 * endpoint `https://native.invalid/<android|ios>/<token>`; lib/push.ts sends to it natively.
 * Plugins are imported lazily, so the website itself never downloads them.
 */

import type { PushState } from "./push-client";

type Platform = "android" | "ios";
type CapGlobal = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
};

export const NATIVE_HOST = "https://native.invalid/";
const OFF_KEY = "native-push-off";
const TOKEN_KEY = "native-push-endpoint";

function cap(): CapGlobal | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { Capacitor?: CapGlobal }).Capacitor;
}

export const isNativeApp = () => Boolean(cap()?.isNativePlatform?.());

export function nativePlatform(): Platform | null {
  if (!isNativeApp()) return null;
  const p = cap()?.getPlatform?.();
  return p === "android" || p === "ios" ? p : null;
}

const push = async () =>
  (await import("@capacitor/push-notifications")).PushNotifications;

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch {}
  },
};

/** Asks the OS for this install's push token (FCM on Android, APNs on iPhone). */
async function fetchToken(): Promise<string | null> {
  const P = await push();
  return new Promise<string | null>((resolve) => {
    let done = false;
    const handles: Promise<{ remove: () => Promise<void> }>[] = [];
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      handles.forEach((h) => void h.then((x) => x.remove()).catch(() => {}));
      resolve(v);
    };
    handles.push(P.addListener("registration", (t) => finish(t.value)));
    handles.push(P.addListener("registrationError", () => finish(null)));
    window.setTimeout(() => finish(null), 15000);
    P.register().catch(() => finish(null));
  });
}

async function saveToken(platform: Platform, token: string) {
  const endpoint = `${NATIVE_HOST}${platform}/${token}`;
  const r = await fetch("/api/push/subscribe", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint,
      keys: { p256dh: platform, auth: "native" },
    }),
  });
  if (r.ok) store.set(TOKEN_KEY, endpoint);
  return r.ok;
}

export async function nativePushState(): Promise<PushState> {
  try {
    const perm = await (await push()).checkPermissions();
    if (perm.receive === "denied") return "denied";
    if (perm.receive !== "granted") return "default";
    return store.get(OFF_KEY) || !store.get(TOKEN_KEY) ? "off" : "on";
  } catch {
    return "unsupported";
  }
}

/** Permission prompt, token, saved for the signed-in member. */
export async function enableNativePush(): Promise<PushState> {
  const platform = nativePlatform();
  if (!platform) return "unsupported";
  try {
    const P = await push();
    let perm = await P.checkPermissions();
    if (perm.receive !== "granted") perm = await P.requestPermissions();
    if (perm.receive === "denied") return "denied";
    if (perm.receive !== "granted") return "default";
    const token = await fetchToken();
    if (!token) return "off";
    store.set(OFF_KEY, null);
    return (await saveToken(platform, token)) ? "on" : "off";
  } catch {
    return "off";
  }
}

async function forgetEndpoint() {
  const endpoint = store.get(TOKEN_KEY);
  store.set(TOKEN_KEY, null);
  if (!endpoint) return;
  await fetch("/api/push/subscribe", {
    method: "DELETE",
    credentials: "include",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  }).catch(() => {});
}

export async function disableNativePush(): Promise<PushState> {
  store.set(OFF_KEY, "1");
  await forgetEndpoint();
  return nativePushState();
}

/** Sign-out: the server forgets this phone and the OS token is revoked (so a late send is refused too). */
export async function forgetNativeDevice() {
  await forgetEndpoint();
  try {
    await (await push()).unregister();
  } catch {}
}

/** Keeps the token current and tied to whoever is signed in (tokens rotate). Once per app session. */
export async function syncNativePush() {
  const platform = nativePlatform();
  if (!platform || store.get(OFF_KEY)) return;
  try {
    if (sessionStorage.getItem("push-synced")) return;
    const perm = await (await push()).checkPermissions();
    if (perm.receive !== "granted") return;
    const token = await fetchToken();
    if (token && (await saveToken(platform, token)))
      sessionStorage.setItem("push-synced", "1");
  } catch {}
}

/** A push that arrived while the app was open (iOS and Android show nothing by themselves then). */
export type ForegroundPush = { title: string; body: string; url: string; type: string; tag: string };

/**
 * App-wide native hooks: Android notification channels, opening the right page when a
 * notification is tapped, and pushes received while the app is open. Returns a cleanup function.
 */
export async function initNative(navigate: (path: string) => void, onReceived?: (p: ForegroundPush) => void) {
  const platform = nativePlatform();
  if (!platform) return () => {};
  const P = await push();
  if (platform === "android") {
    const lang = document.documentElement.lang === "en" ? "en" : "fr";
    await P.createChannel({
      id: "messages",
      name: "Messages",
      description: lang === "fr" ? "Messages privés" : "Direct messages",
      importance: 5,
      visibility: 0,
      vibration: true,
    }).catch(() => {});
    await P.createChannel({
      id: "general",
      name: lang === "fr" ? "Activité" : "Activity",
      description:
        lang === "fr"
          ? "Réponses, mentions, élus suivis"
          : "Replies, mentions, followed officials",
      importance: 4,
      visibility: 0,
      vibration: true,
    }).catch(() => {});
  }
  const tapped = await P.addListener("pushNotificationActionPerformed", (a) => {
    const url = (a.notification.data as { url?: unknown } | undefined)?.url;
    if (typeof url !== "string" || !url.startsWith("/")) return;
    // Already on that page (the app was opened on it at launch): no second navigation.
    if (url === location.pathname + location.search) return;
    navigate(url);
  });
  const received = await P.addListener("pushNotificationReceived", (n) => {
    const d = (n.data ?? {}) as { url?: unknown; type?: unknown; tag?: unknown; aps?: { alert?: { title?: string; body?: string } } };
    const url = typeof d.url === "string" && d.url.startsWith("/") ? d.url : null;
    // Calls ring through CallKit or the Android call screen, never as a banner.
    if (!url || d.type === "call" || d.type === "call_cancel") return;
    onReceived?.({
      title: n.title || d.aps?.alert?.title || "POLITIQUE",
      body: n.body || d.aps?.alert?.body || "",
      url,
      type: typeof d.type === "string" ? d.type : "",
      tag: typeof d.tag === "string" ? d.tag : url,
    });
  });
  return () => {
    void tapped.remove();
    void received.remove();
  };
}

type ShellBadge = { setBadge: (o: { count: number }) => Promise<void> };
let shellBadge: Promise<ShellBadge | null> | null = null;

/**
 * The number on the app icon, kept equal to the unread badges inside the app. iOS through the app's
 * own plugin (mobile/ios/App/App/PolitiqueShellPlugin.swift); Android launchers count the
 * notifications still in the shade, so there the read ones are simply cleared.
 */
export async function setNativeBadge(count: number) {
  const platform = nativePlatform();
  if (!platform) return;
  if (platform === "ios") {
    shellBadge ??= import("@capacitor/core").then(({ registerPlugin }) => registerPlugin<ShellBadge>("PolitiqueShell")).catch(() => null);
    await (await shellBadge)?.setBadge({ count: Math.max(0, count) }).catch(() => {});
  }
  if (count === 0) await (await push()).removeAllDeliveredNotifications().catch(() => {});
}

/** Removes the delivered notifications that point at a page now read (a conversation, the list). */
export async function clearDelivered(match: (url: string, type: string) => boolean) {
  if (!nativePlatform()) return;
  try {
    const P = await push();
    const { notifications } = await P.getDeliveredNotifications();
    const done = notifications.filter((n) => {
      const d = (n.data ?? {}) as { url?: unknown; type?: unknown };
      return typeof d.url === "string" && match(d.url, typeof d.type === "string" ? d.type : "");
    });
    if (done.length) await P.removeDeliveredNotifications({ notifications: done });
  } catch {}
}

const LINK_HOSTS = [
  "www.politique-ci.com",
  "politique-ci.com",
  "politique.prototypex.org",
];
const LAUNCH_KEY = "app-launch-link";

/** The path to open for a politique-ci.com link tapped elsewhere on the phone, or null. */
function linkPath(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (!LINK_HOSTS.includes(u.hostname)) return null;
    return u.pathname + u.search + u.hash;
  } catch {
    return null;
  }
}

/**
 * Universal links: a politique-ci.com link tapped in WhatsApp, Mail or Safari opens the app
 * (public/.well-known/apple-app-site-association) and the app shows that page. Uses the
 * native App plugin shipped in mobile/ through the bridge, so the site adds no package.
 * Called once by the root shell (app/components/shell/in-app.tsx), signed in or not.
 */
export async function listenAppLinks(navigate: (path: string) => void) {
  try {
    const { registerPlugin } = await import("@capacitor/core");
    type Handle = { remove: () => Promise<void> };
    const App = registerPlugin<{
      getLaunchUrl: () => Promise<{ url?: string } | undefined>;
      addListener: (
        e: "appUrlOpen",
        cb: (d: { url: string }) => void,
      ) => Promise<Handle>;
    }>("App");
    // One door for the link the app was opened with and the links tapped while it runs. Each handled
    // link is remembered: on iOS getLaunchUrl is the last link opened in this process, so without
    // that a page reload would send the member back to it.
    let lastAt = 0;
    const open = (url: string | undefined) => {
      const path = linkPath(url);
      if (!url || !path) return;
      // At cold start the same link arrives twice (launch URL, then the retained appUrlOpen event).
      if (sessionStorage.getItem(LAUNCH_KEY) === url && Date.now() - lastAt < 3000)
        return;
      lastAt = Date.now();
      sessionStorage.setItem(LAUNCH_KEY, url);
      if (path !== location.pathname + location.search + location.hash)
        navigate(path);
    };
    const launch = await App.getLaunchUrl().catch(() => undefined);
    if (launch?.url && sessionStorage.getItem(LAUNCH_KEY) !== launch.url)
      open(launch.url);
    const h = await App.addListener("appUrlOpen", (d) => open(d.url));
    return () => void h.remove();
  } catch {
    return () => {};
  }
}
