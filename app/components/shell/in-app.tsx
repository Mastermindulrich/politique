"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { haptic } from "@/lib/haptics";
import { listenAppLinks } from "@/lib/native";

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
  endRefresh: () => Promise<void>;
};

/** The page's resolved look: the member's choice, or the phone's setting. */
function isDark() {
  const t = document.documentElement.getAttribute("data-theme");
  return (
    t === "dark" ||
    (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches)
  );
}

/**
 * Native behaviour for the iPhone and Android apps (html.in-app, see app/layout.tsx). Does nothing
 * on the website. Native plugins are reached through the bridge, so the site ships no plugin code.
 *  - the splash goes as soon as the page is painted
 *  - status bar text and the area behind the bounce follow the page's light or dark theme
 *  - no pinch zoom, no "< > Done" strip above the iPhone keyboard
 *  - links to other sites and files to download open in an in-app browser sheet
 *  - pull to refresh (native spinner, MainViewController.swift) reloads the page's data
 *  - a politique-ci.com link tapped in another app opens that page here
 */
export function InAppShell() {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const shell = useRef<ShellPlugin | null>(null);
  const pulled = useRef(false);

  // The native spinner stops when the fresh page is on screen.
  useEffect(() => {
    if (!refreshing && pulled.current) {
      pulled.current = false;
      void shell.current?.endRefresh().catch(() => {});
    }
  }, [refreshing]);

  useEffect(() => {
    const html = document.documentElement;
    if (!html.classList.contains("in-app")) return;
    const cap = (
      window as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          getPlatform?: () => string;
        };
      }
    ).Capacitor;
    if (!cap?.isNativePlatform?.()) return;
    const ios = cap.getPlatform?.() === "ios";

    // An app never zooms like a web page.
    const meta = document.querySelector('meta[name="viewport"]');
    if (meta && !/user-scalable/.test(meta.getAttribute("content") || "")) {
      meta.setAttribute(
        "content",
        `${meta.getAttribute("content")}, maximum-scale=1, user-scalable=no`,
      );
    }

    let browser: BrowserPlugin | null = null;
    let statusBar: StatusBarPlugin | null = null;
    const theme = () => {
      const dark = isDark();
      // "DARK" is the style for dark backgrounds: light status bar text.
      void statusBar
        ?.setStyle({ style: dark ? "DARK" : "LIGHT" })
        .catch(() => {});
      void shell.current?.setTheme({ dark }).catch(() => {});
    };
    const observer = new MutationObserver(theme);
    const scheme = matchMedia("(prefers-color-scheme: dark)");

    void import("@capacitor/core")
      .then(({ registerPlugin }) => {
        browser = registerPlugin<BrowserPlugin>("Browser");
        statusBar = registerPlugin<StatusBarPlugin>("StatusBar");
        if (ios) shell.current = registerPlugin<ShellPlugin>("PolitiqueShell");
        // Painted: the splash can go (it goes by itself after 3 s anyway, see mobile/capacitor.config.ts).
        void registerPlugin<SplashPlugin>("SplashScreen")
          .hide({ fadeOutDuration: 200 })
          .catch(() => {});
        void registerPlugin<KeyboardPlugin>("Keyboard")
          .setAccessoryBarVisible({ isVisible: false })
          .catch(() => {});
        theme();
        observer.observe(html, {
          attributes: true,
          attributeFilter: ["data-theme"],
        });
        scheme.addEventListener("change", theme);
      })
      .catch(() => {});

    // Other sites, and files to download, open in the in-app browser sheet (Safari View Controller,
    // Custom Tab) instead of replacing the app's page. mailto:, tel: and blob: keep their own handling.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as HTMLElement | null)?.closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (!a || !browser) return;
      let to: URL;
      try {
        to = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (to.protocol !== "https:" && to.protocol !== "http:") return;
      if (to.origin === location.origin && !a.hasAttribute("download")) return;
      e.preventDefault();
      const target = to.href;
      void browser
        .open({
          url: target,
          presentationStyle: "popover",
          toolbarColor: isDark() ? "#0e0f11" : "#ffffff",
        })
        .catch(() => {
          location.href = target;
        });
    };
    document.addEventListener("click", onClick, true);

    // Native pull-to-refresh asks the page to reload its data. Inside a conversation (a full-screen
    // overlay with its own scrolling) there is nothing to reload this way.
    const w = window as unknown as { __politiquePull?: () => boolean };
    w.__politiquePull = () => {
      if (html.classList.contains("chat-open")) return false;
      haptic();
      pulled.current = true;
      startRefresh(() => router.refresh());
      return true;
    };

    const links = listenAppLinks((path) => router.push(path));

    return () => {
      document.removeEventListener("click", onClick, true);
      observer.disconnect();
      scheme.removeEventListener("change", theme);
      delete w.__politiquePull;
      void links.then((stop) => stop());
    };
  }, [router, startRefresh]);

  return null;
}
