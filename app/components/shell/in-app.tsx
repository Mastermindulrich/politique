"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { haptic } from "@/lib/haptics";
import { androidBuild, listenAppLinks } from "@/lib/native";
import { forgetSavedSession, keepSession } from "@/lib/session-backup";

type BrowserPlugin = {
  open: (o: {
    url: string;
    presentationStyle?: "fullscreen" | "popover";
    toolbarColor?: string;
  }) => Promise<void>;
};
type KeyboardPlugin = {
  setAccessoryBarVisible: (o: { isVisible: boolean }) => Promise<void>;
};
type StatusBarPlugin = {
  setStyle: (o: { style: "DARK" | "LIGHT" | "DEFAULT" }) => Promise<void>;
};
type SplashPlugin = {
  hide: (o?: { fadeOutDuration?: number }) => Promise<void>;
};
type ShellPlugin = {
  setTheme: (o: { dark: boolean }) => Promise<void>;
};

/** The page's resolved look: the member's choice, or the phone's setting. */
function isDark() {
  const t = document.documentElement.getAttribute("data-theme");
  return (
    t === "dark" ||
    (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches)
  );
}

/** Capacitor's bridge, present only inside the apps. */
function capacitor() {
  return (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        getPlatform?: () => string;
      };
    }
  ).Capacitor;
}

/** Pull-to-refresh: how far the indicator travels before a release reloads, and its furthest point. */
const PULL_TRIGGER = 64;
const PULL_MAX = 92;

/** Back under the top bar (the CSS transition does the sliding). */
function hideIndicator(el: HTMLElement) {
  el.classList.remove("is-pulling", "is-refreshing");
  document.documentElement.classList.remove("pull-refreshing");
  el.style.transform = "";
  el.style.opacity = "";
  el.style.setProperty("--p", "0");
}

// Only fields that actually bring up a keyboard count. A checkbox or a file button takes focus
// without one, and hiding the bars for those would look like a glitch.
const TYPING = new Set(["text", "search", "email", "tel", "url", "password", "number", ""]);
function editable(t: EventTarget | null) {
  if (!(t instanceof HTMLElement)) return false;
  if (t.tagName === "TEXTAREA" || t.isContentEditable) return true;
  return t instanceof HTMLInputElement && TYPING.has(t.type);
}

/**
 * Native behaviour for the iPhone and Android apps (html.in-app, see app/layout.tsx). Does nothing
 * on the website. Native plugins are reached through the bridge, so the site ships no plugin code.
 *  - the splash goes as soon as the page is painted
 *  - status bar text and the area behind the web view follow the page's light or dark theme
 *  - no pinch zoom, no "< > Done" strip above the iPhone keyboard
 *  - links to other sites, new-tab links and files to download open in an in-app browser sheet
 *  - pull down at the top of a page to reload its data (drawn here: the apps turn off the web
 *    view's rubber band so the bars never detach, which also silences the native spinner)
 *  - a politique-ci.com link tapped in another app opens that page here
 * Android's back gesture is answered in edge-back.tsx.
 */
export function InAppShell() {
  const router = useRouter();
  const [native, setNative] = useState(false);
  const indicator = useRef<HTMLDivElement>(null);
  const [refreshing, startRefresh] = useTransition();
  // A reload the member asked for by pulling, and when it started (the spinner shows at least 600 ms).
  const pull = useRef({ active: false, since: 0 });
  const pathname = usePathname();

  // A field that leaves the page with the keyboard up sends no focusout. That is exactly what the
  // sign-up code does: six digits typed, the form is gone, Ma commune opens, and the tab bar stayed
  // hidden as if the keyboard were still there. Every new screen checks again.
  useEffect(() => {
    const html = document.documentElement;
    if (!html.classList.contains("kb-open")) return;
    const id = window.setTimeout(() => {
      if (!editable(document.activeElement)) html.classList.remove("kb-open");
    }, 80);
    return () => window.clearTimeout(id);
  }, [pathname]);

  useEffect(() => {
    const html = document.documentElement;
    if (!html.classList.contains("in-app")) return;
    const cap = capacitor();
    if (!cap?.isNativePlatform?.()) return;
    const ios = cap.getPlatform?.() === "ios";
    setNative(true);

    // An app never zooms like a web page.
    const meta = document.querySelector('meta[name="viewport"]');
    if (meta && !/user-scalable/.test(meta.getAttribute("content") || "")) {
      meta.setAttribute(
        "content",
        `${meta.getAttribute("content")}, maximum-scale=1, user-scalable=no`,
      );
    }

    let statusBar: StatusBarPlugin | null = null;
    let shell: ShellPlugin | null = null;
    const theme = () => {
      const dark = isDark();
      // "DARK" is the style for dark backgrounds: light status bar text.
      void statusBar
        ?.setStyle({ style: dark ? "DARK" : "LIGHT" })
        .catch(() => {});
      void shell?.setTheme({ dark }).catch(() => {});
    };
    const observer = new MutationObserver(theme);
    const scheme = matchMedia("(prefers-color-scheme: dark)");

    // The plugins arrive with the bridge module; a tap that comes first waits for them (see onClick).
    // Boxed: a plugin is a thenable Proxy, and a promise resolved with it never settles (lib/native.ts).
    const ready: Promise<{ browser: BrowserPlugin } | null> = import("@capacitor/core")
      .then(({ registerPlugin }) => {
        statusBar = registerPlugin<StatusBarPlugin>("StatusBar");
        // The app's own plugin: every iPhone build, and Android from its second shell version on
        // (there it paints the system bars and the area behind the page: MainActivity.paint).
        if (ios || androidBuild() >= 2) shell = registerPlugin<ShellPlugin>("PolitiqueShell");
        // Painted, in the real typeface: the splash can go once the fonts are in (or after 1.5 s, so
        // a slow network never holds it; it goes by itself after 3 s anyway, mobile/capacitor.config.ts).
        const splash = registerPlugin<SplashPlugin>("SplashScreen");
        void Promise.race([document.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, 1500))])
          .then(() => splash.hide({ fadeOutDuration: 200 }))
          .catch(() => {});
        // The accessory bar is an iPhone thing: Android's Keyboard plugin answers "not implemented".
        if (ios) {
          void registerPlugin<KeyboardPlugin>("Keyboard")
            .setAccessoryBarVisible({ isVisible: false })
            .catch(() => {});
        }
        theme();
        observer.observe(html, {
          attributes: true,
          attributeFilter: ["data-theme"],
        });
        scheme.addEventListener("change", theme);
        return { browser: registerPlugin<BrowserPlugin>("Browser") };
      })
      .catch(() => null);

    // Other sites, links meant for a new tab (an app has no tabs: the sheet shows them over the
    // current page, a half-filled form included) and files to download open in the in-app browser
    // sheet (Safari View Controller, Custom Tab) instead of replacing the app's page or jumping to
    // Safari. mailto:, tel: and blob: keep their own handling.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as HTMLElement | null)?.closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (!a) return;
      let to: URL;
      try {
        to = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (to.protocol !== "https:" && to.protocol !== "http:") return;
      // Links that hand the address to a native app of their own (maps, WhatsApp) do it themselves.
      if (a.hasAttribute("data-native-link")) return;
      if (
        to.origin === location.origin &&
        a.target !== "_blank" &&
        !a.hasAttribute("download")
      )
        return;
      e.preventDefault();
      const url = to.href;
      void ready
        .then((box) =>
          box
            ? box.browser.open({
                url,
                presentationStyle: "popover",
                toolbarColor: isDark() ? "#0e0f11" : "#ffffff",
              })
            : Promise.reject(new Error("no browser")),
        )
        .catch(() => {
          // No sheet available: the phone opens it its own way.
          location.href = url;
        });
    };
    document.addEventListener("click", onClick, true);

    // Offline copies of pages and photos (public/sw.js). Only builds that let the web view run a
    // service worker have navigator.serviceWorker (app-bound domains, mobile/ios Info.plist).
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
    // Signing out leaves no page copy of the account on the phone.
    const onSubmit = (e: SubmitEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.("form[data-signout]")) return;
      navigator.serviceWorker?.controller?.postMessage({ kind: "forget" });
      void caches?.delete("pq-pages-v1").catch(() => {});
      // …the saved sign-in leaves the phone's Keychain / Keystore (lib/session-backup.ts)…
      forgetSavedSession();
      // …and the widgets and share sheet stop acting for this account.
      void (shell as unknown as { setDeviceToken?: (o: { token: string }) => Promise<void> } | null)?.setDeviceToken?.({ token: "" }).catch(() => {});
    };
    document.addEventListener("submit", onSubmit, true);

    const links = listenAppLinks((path) => {
      // "Publier" from the app icon's quick actions while that page is already open: no
      // navigation (only ?publier=1 would change, which nothing watches), the composer is told.
      const to = new URL(path, location.origin);
      if (to.searchParams.has("publier") && to.pathname === location.pathname) {
        window.dispatchEvent(new Event("politique:compose"));
        return;
      }
      router.push(path);
    });

    // While the keyboard is up, the tab bar and the compose button step out of the way instead of
    // floating over the keyboard, the way they do in every chat app.
    const settle = () => {
      if (editable(document.activeElement)) html.classList.add("kb-open");
      else html.classList.remove("kb-open");
    };
    const onFocusIn = (e: FocusEvent) => {
      if (editable(e.target)) html.classList.add("kb-open");
    };
    // A tap that moves from one field to the next must not make the bars flash back in; and a field
    // that is removed from the page sends no focusout at all, so every tap checks again.
    const onFocusOut = () => window.setTimeout(settle, 80);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerup", onFocusOut);
    // A scroll ends in pointercancel, not pointerup: it must check too, or a member who only
    // scrolls never gets the bar back.
    document.addEventListener("pointercancel", onFocusOut);
    // The keyboard going down is the surest sign of all.
    const vv = window.visualViewport;
    // Android closes the keyboard on the back gesture and leaves the field focused, so focus says
    // nothing there. The page itself gets shorter while the keyboard is up (the app resizes the web
    // view), so its height against the tallest it has been at this width is the sign.
    const tall = { w: window.innerWidth, h: window.innerHeight };
    const onViewport = () => {
      if (!ios) {
        if (window.innerWidth !== tall.w) {
          tall.w = window.innerWidth;
          tall.h = window.innerHeight;
        } else tall.h = Math.max(tall.h, window.innerHeight);
        const up = tall.h - window.innerHeight > 140;
        if (up && editable(document.activeElement)) html.classList.add("kb-open");
        else if (!up) html.classList.remove("kb-open");
        return;
      }
      if (vv && vv.height > window.innerHeight * 0.85) settle();
    };
    vv?.addEventListener("resize", onViewport);
    if (!ios) window.addEventListener("resize", onViewport);

    // The sign-in is also kept in the phone's own safe; a page that lost it signs back in.
    let stopKeeping = () => {};
    let gone = false;
    const keep = window.setTimeout(() => void keepSession().then((stop) => (gone ? stop() : (stopKeeping = stop))), 600);

    return () => {
      gone = true;
      window.clearTimeout(keep);
      stopKeeping();
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerup", onFocusOut);
      document.removeEventListener("pointercancel", onFocusOut);
      vv?.removeEventListener("resize", onViewport);
      window.removeEventListener("resize", onViewport);
      html.classList.remove("kb-open");
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
      observer.disconnect();
      scheme.removeEventListener("change", theme);
      void links.then((stop) => stop());
    };
  }, [router]);

  // Pull to refresh, the gesture every feed app has: pulling down at the very top of a page draws a
  // spinner out from under the top bar; let go once its circle is full and the page's data reloads.
  useEffect(() => {
    if (!native) return;
    const el = indicator.current;
    if (!el) return;
    const html = document.documentElement;
    const state = pull.current;
    let startX = 0;
    let startY = 0;
    let armed = false;
    let pulling = false;
    let dist = 0;
    let safety = 0;

    const scrollTop = () => window.scrollY || html.scrollTop || 0;
    // Inside something that scrolls by itself (a conversation, a sheet, a carousel) the pull is its own.
    const ownScroller = (t: EventTarget | null) => {
      const start = t instanceof Element ? t : null;
      if (!start || start.closest('[role="dialog"]')) return true;
      for (let n: Element | null = start; n && n !== document.body; n = n.parentElement) {
        const o = getComputedStyle(n).overflowY;
        if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight)
          return true;
      }
      return false;
    };
    const paint = () => {
      const p = Math.min(dist / PULL_TRIGGER, 1);
      el.style.transform = `translate3d(-50%, ${dist}px, 0)`;
      el.style.opacity = String(Math.min(dist / 28, 1));
      // The logo's seats light up one after another, left to right, as the page is pulled.
      el.style.setProperty("--p", p.toFixed(3));
    };

    const onStart = (e: TouchEvent) => {
      armed = false;
      pulling = false;
      if (state.active || e.touches.length !== 1) return;
      // A conversation, or anything covering the screen: the pull belongs to that, not to the page.
      if (html.classList.contains("chat-open") || html.classList.contains("overlay-open") || html.classList.contains("guide-open")) return;
      if (scrollTop() > 0 || ownScroller(e.target)) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      armed = true;
    };
    const onMove = (e: TouchEvent) => {
      if (!armed) return;
      const dy = e.touches[0].clientY - startY;
      const dx = e.touches[0].clientX - startX;
      if (!pulling) {
        // Scrolling the page, or swiping sideways: not a pull.
        if (
          dy < 0 ||
          scrollTop() > 0 ||
          (Math.abs(dx) > 10 && Math.abs(dx) > dy)
        ) {
          armed = false;
          return;
        }
        if (dy < 12) return;
        pulling = true;
        // The spinner comes out from under the page's top bar, when there is one.
        const bar = document.querySelector(".bar.top-0");
        const bottom = bar ? bar.getBoundingClientRect().bottom : 0;
        el.style.top = bottom > 0 ? `${bottom}px` : "";
        el.classList.add("is-pulling");
      }
      // The indicator follows at about half the finger's speed, like a rubber band.
      const next = Math.min(PULL_MAX, (dy - 12) * 0.55);
      if (next >= PULL_TRIGGER && dist < PULL_TRIGGER) haptic();
      dist = next;
      // Painted from the touch itself, not a frame later: the phone already sends one movement per
      // frame, and a frame of our own on top is what makes things trail behind the finger.
      paint();
    };
    const onEnd = () => {
      if (!armed) return;
      armed = false;
      if (!pulling) return;
      pulling = false;
      if (dist < PULL_TRIGGER) {
        dist = 0;
        hideIndicator(el);
        return;
      }
      // Full circle: reload. The spinner rests below the bar until the fresh page is on screen.
      const since = performance.now();
      state.active = true;
      state.since = since;
      dist = 0;
      el.classList.remove("is-pulling");
      el.classList.add("is-refreshing");
      // The logo at the top of home waves along with it.
      html.classList.add("pull-refreshing");
      el.style.transform = `translate3d(-50%, ${PULL_TRIGGER}px, 0)`;
      el.style.opacity = "1";
      startRefresh(() => router.refresh());
      // Never spin for ever, whatever the network does.
      window.clearTimeout(safety);
      safety = window.setTimeout(() => {
        if (state.active && state.since === since) {
          state.active = false;
          hideIndicator(el);
        }
      }, 8000);
    };

    const opts: AddEventListenerOptions = { passive: true };
    document.addEventListener("touchstart", onStart, opts);
    document.addEventListener("touchmove", onMove, opts);
    document.addEventListener("touchend", onEnd, opts);
    document.addEventListener("touchcancel", onEnd, opts);
    return () => {
      document.removeEventListener("touchstart", onStart, opts);
      document.removeEventListener("touchmove", onMove, opts);
      document.removeEventListener("touchend", onEnd, opts);
      document.removeEventListener("touchcancel", onEnd, opts);
      window.clearTimeout(safety);
    };
  }, [native, router, startRefresh]);

  // The fresh page is on screen: the spinner slides back under the bar (after its minimum showing).
  useEffect(() => {
    const state = pull.current;
    if (refreshing || !state.active) return;
    const wait = Math.max(0, 600 - (performance.now() - state.since));
    const t = window.setTimeout(() => {
      state.active = false;
      if (indicator.current) hideIndicator(indicator.current);
    }, wait);
    return () => window.clearTimeout(t);
  }, [refreshing]);

  if (!native) return null;
  return (
    <div ref={indicator} className="pull-indicator" aria-hidden="true">
      <PullLogo />
    </div>
  );
}

/**
 * The POLITIQUE logo (the Hémicycle: seats around a lectern) as the pull-to-refresh animation.
 * Seats are grouped by where they sit around the arc, left to right (--i, 0 to 4): pulling lights
 * them in that order (--p on the indicator), and while the page refreshes a wave runs through them.
 */
const SEATS: [number, number, string, number][] = [
  [157, 700, "#F07C00", 0],
  [307, 700, "#F07C00", 0],
  [261, 449, "#F07C00", 1],
  [512, 345, "#FFFFFF", 2],
  [512, 495, "#FFFFFF", 2],
  [763, 449, "#0A7A4A", 3],
  [867, 700, "#0A7A4A", 4],
  [717, 700, "#0A7A4A", 4],
];

export function PullLogo() {
  return (
    <svg viewBox="100 290 824 530">
      {SEATS.map(([cx, cy, fill, i]) => (
        <circle key={`${cx}-${cy}`} className="seat" cx={cx} cy={cy} r={66} fill={fill} style={{ "--i": i } as React.CSSProperties} />
      ))}
      <rect className="lectern" x={402} y={626} width={220} height={140} rx={40} fill="#FFFFFF" />
    </svg>
  );
}
