/* POLITIQUE service worker: Web Push and notification clicks, plus, inside the iPhone and Android
 * apps only, an offline copy of what the member has already seen (see "Offline" at the end). */
const ICON = "/icons/icon-192.png";
const BADGE = "/icons/badge-96.png";
const isApple = /Safari/.test(self.navigator.userAgent) && !/Chrome|Chromium|Android/.test(self.navigator.userAgent);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      // Caches of an older version of this file go.
      const keep = new Set(Object.values(CACHES));
      for (const k of await caches.keys()) if (k.startsWith("pq-") && !keep.has(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "POLITIQUE", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "POLITIQUE";
  const url = data.url || "/notifications";
  // A message reached this browser: the sender's second tick (app/api/app/delivered).
  const conv = data.type === "message" && /^\/messages\/([0-9a-f-]{36})/.exec(url);
  const receipt = conv
    ? fetch("/api/app/delivered", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversation: conv[1] }) }).catch(() => {})
    : Promise.resolve();
  event.waitUntil(receipt);
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const focused = wins.find((w) => w.focused && w.visibilityState === "visible");
      // The open, focused tab already shows its own banner and plays its sound. Browsers other
      // than Safari allow skipping the system notification then; Safari requires one per push.
      if (focused && !isApple && data.type !== "verification") {
        focused.postMessage({ kind: "push", data });
        return;
      }
      if (typeof data.unread === "number" && self.navigator.setAppBadge) {
        try { await self.navigator.setAppBadge(data.unread); } catch {}
      }
      await self.registration.showNotification(title, {
        body: data.body || "",
        icon: data.icon || ICON,
        badge: BADGE,
        tag: data.tag,
        renotify: Boolean(data.tag),
        timestamp: data.ts || Date.now(),
        data: { url },
        lang: "fr",
        // An incoming call stays on screen and buzzes until it is answered or replaced by "missed call".
        requireInteraction: data.type === "call",
        vibrate: data.type === "call" ? [400, 200, 400, 200, 400] : undefined,
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/notifications", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const same = wins.find((w) => w.url === target) || wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (same) {
        await same.focus();
        if (same.url !== target && "navigate" in same) {
          try { await same.navigate(target); } catch { same.postMessage({ kind: "navigate", url: target }); }
        }
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The push service rotated the keys: save the new subscription for the same member.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const opts = event.oldSubscription && event.oldSubscription.options;
      if (!opts) return;
      const sub = await self.registration.pushManager.subscribe(opts);
      await fetch("/api/push/subscribe", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
    })(),
  );
});


/* ---------------------------------------------------------------------------------------------
 * Offline (apps only: the user agent carries "PolitiqueApp"; the website keeps plain browser
 * caching). Networks in Côte d'Ivoire drop and crawl, so:
 *  - build files (/_next/static, fonts, icons, stickers) never change under a name: cache first;
 *  - photos from Supabase storage: cache first, at most ~250 kept;
 *  - opening a page: network first, but after 4 s without an answer (or with none at all) the copy
 *    saved the last time that page was opened is shown, and replaced as soon as the network answers
 *    (the page shows a "hors ligne" strip meanwhile, app/components/shell/offline-strip.tsx);
 *  - everything else (data, server actions, auth, realtime) goes to the network untouched.
 * Signing out empties the page copies (the page asks with {kind:"forget"}).
 * ------------------------------------------------------------------------------------------- */
var CACHES = { static: "pq-static-v1", pages: "pq-pages-v1", media: "pq-media-v1", meta: "pq-meta-v1" };
const IN_APP = /PolitiqueApp\//.test(self.navigator.userAgent);
const PAGE_WAIT = 4000;
const MAX_PAGES = 60;
const MAX_MEDIA = 250;

async function trim(name, max) {
  const c = await caches.open(name);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

async function cacheFirst(req, name, max, cors) {
  // Cache storage can fail (full disk, storage cleared by the system): then plain network.
  const c = await caches.open(name).catch(() => null);
  if (!c) return fetch(req);
  const hit = await c.match(req.url, { ignoreVary: true }).catch(() => null);
  if (hit) return hit;
  // A photo shown by an <img> is fetched "no-cors" (an opaque answer, which cannot be checked and
  // weighs megabytes in the cache's books). Supabase answers CORS, so it is fetched as such.
  const res = await fetch(cors ? new Request(req.url, { mode: "cors", credentials: "omit" }) : req);
  if (res.ok && (res.type === "basic" || res.type === "cors")) {
    c.put(req.url, res.clone()).then(() => (max ? trim(name, max) : null)).catch(() => {});
  }
  return res;
}

/** The address a page copy is kept under: path and query, no fragment. */
function pageKey(url) {
  const u = new URL(url);
  u.hash = "";
  return u.href;
}

async function page(event) {
  const req = event.request;
  const key = pageKey(req.url);
  // Cache storage can fail (full disk, storage cleared by the system): then plain network.
  const c = await caches.open(CACHES.pages).catch(() => null);
  if (!c) return fetch(req);
  const network = fetch(req).then((res) => {
    // Only a real page of the site is kept: not a redirect to the login, not an error page.
    if (res.ok && res.type === "basic" && !res.redirected && (res.headers.get("content-type") || "").includes("text/html")) {
      // Not event.waitUntil: when the saved copy was already shown, the event is over and
      // waitUntil throws, which lost the fresh copy.
      c.put(key, res.clone()).then(() => trim(CACHES.pages, MAX_PAGES)).catch(() => {});
    }
    return res;
  });
  const saved = await c.match(key).catch(() => null);
  if (!saved) return network.catch(() => offlinePage(req.url));
  // A saved copy exists: the network has PAGE_WAIT ms, then the copy is shown. A server error
  // (5xx) is not a better answer than the copy either.
  const late = new Promise((resolve) => setTimeout(() => resolve("late"), PAGE_WAIT));
  try {
    const first = await Promise.race([network, late]);
    if (first !== "late" && first.status < 500) return first;
  } catch {
    return saved;
  }
  return saved;
}

/**
 * The language the member reads the site in, as the page last told it (OfflineStrip saves
 * document.documentElement.lang in CACHES.meta): a French account on an English phone gets the
 * offline screen in French. Before any page has said it: the phone's language, as before.
 */
async function chosenLang() {
  try {
    const saved = await caches.match("/__lang", { cacheName: CACHES.meta });
    const v = saved ? (await saved.text()).trim() : "";
    if (v === "en" || v === "fr") return v;
  } catch {}
  return /^en\b/i.test((self.navigator && self.navigator.language) || "") ? "en" : "fr";
}

/**
 * The screen shown when a page is opened with no network and no copy of it is kept (the site, or a
 * page the app never opened): instead of the browser's own error page or a blank white screen in
 * the app, a POLITIQUE screen that says what happened and opens the page by itself once the
 * connection is back. Nothing here is cached; it exists only inside this file.
 */
async function offlinePage(url) {
  const en = (await chosenLang()) === "en";
  const t = en
    ? { title: "No connection", body: "This page needs the internet. It will open by itself as soon as the connection is back.", retry: "Try again", back: "Back" }
    : { title: "Pas de connexion", body: "Cette page a besoin d'internet. Elle s'ouvrira d'elle-même dès le retour de la connexion.", retry: "Réessayer", back: "Retour" };
  const html = `<!doctype html><html lang="${en ? "en" : "fr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0A7A4A"><title>POLITIQUE · ${t.title}</title>
<style>:root{color-scheme:light dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;padding-top:max(24px,env(safe-area-inset-top));font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#fff;color:#0f1419}
@media (prefers-color-scheme:dark){body{background:#000;color:#e7e9ea}p{color:#8b98a5!important}.ghost{border-color:#2f3336!important;color:#e7e9ea!important}}
main{max-width:340px;text-align:center}svg{display:block;margin:0 auto 18px}h1{font-size:22px;margin:0 0 8px}p{margin:0 0 22px;color:#536471}
button{font:inherit;font-weight:700;border-radius:999px;padding:12px 22px;border:0;margin:4px;cursor:pointer}.go{background:#0A7A4A;color:#fff}.ghost{background:transparent;border:1px solid #cfd9de;color:#0f1419}</style></head>
<body><main><svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#0A7A4A" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 8.8a15 15 0 0 1 4.2-2.6M9.6 5.2A15 15 0 0 1 22 8.8M5 12.5a10 10 0 0 1 3.4-2M12.8 9.6A10 10 0 0 1 19 12.5M8.5 16.1a5 5 0 0 1 5.6-.6M12 20h.01M3 3l18 18"/></svg>
<h1>${t.title}</h1><p>${t.body}</p><button class="go" onclick="location.reload()">${t.retry}</button>${"<button class=\"ghost\" onclick=\"history.length>1?history.back():location.assign('/')\">" + t.back + "</button>"}</main>
<script>addEventListener("online",function(){location.reload()});setInterval(function(){if(navigator.onLine)fetch(${JSON.stringify(url)},{method:"HEAD",cache:"no-store"}).then(function(r){if(r.ok)location.reload()}).catch(function(){})},5000)</script></body></html>`;
  return new Response(html, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  // The website keeps plain browser caching; only a page that cannot be reached at all gets the
  // offline screen above instead of the browser's error page.
  if (!IN_APP) {
    if (req.mode === "navigate" && req.method === "GET" && new URL(req.url).origin === self.location.origin) {
      event.respondWith(fetch(req).catch(() => offlinePage(req.url)));
    }
    return;
  }
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (/^\/(api|auth|controle|admin)(\/|$)/.test(url.pathname)) return;
    if (url.pathname.startsWith("/_next/static/") || /^\/(fonts|icons|stickers|emoji|brand|mediapipe)\//.test(url.pathname)) {
      event.respondWith(cacheFirst(req, CACHES.static, 0));
      return;
    }
    // A page opened (not the data of an in-app move, which carries the RSC header).
    if (req.mode === "navigate" && !req.headers.get("RSC")) {
      event.respondWith(page(event));
    }
    return;
  }
  // Photos and videos posters kept in Supabase storage (public buckets; signed links change each time).
  if (url.hostname.endsWith(".supabase.co") && url.pathname.startsWith("/storage/v1/object/public/") && req.destination === "image") {
    event.respondWith(cacheFirst(req, CACHES.media, MAX_MEDIA, true).catch(() => fetch(req)));
  }
});

self.addEventListener("message", (event) => {
  const kind = event.data && event.data.kind;
  if (kind === "forget") event.waitUntil(caches.delete(CACHES.pages));
});
