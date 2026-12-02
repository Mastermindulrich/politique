"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { haptic } from "@/lib/haptics";

type BrowserPlugin = { open: (o: { url: string; presentationStyle?: "fullscreen" | "popover"; toolbarColor?: string }) => Promise<void> };
type KeyboardPlugin = { setAccessoryBarVisible: (o: { isVisible: boolean }) => Promise<void>; setStyle?: (o: { style: "DARK" | "LIGHT" | "DEFAULT" }) => Promise<void> };

/**
 * Native behaviour for the iPhone and Android apps (html.in-app, see app/layout.tsx).
 * Does nothing on the website. Native plugins are reached through the bridge, so the site
 * itself ships no plugin code.
 *  - no pinch zoom (an app never zooms like a page)
 *  - no "< > Done" bar above the keyboard
 *  - links to other sites open in an in-app browser sheet instead of leaving the app
 *  - pull to refresh (the native spinner, MainViewController.swift) reloads the page's data
 */
export function InAppShell() {
  const router = useRouter();

  useEffect(() => {
    const html = document.documentElement;
    if (!html.classList.contains("in-app")) return;
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (!cap?.isNativePlatform?.()) return;

    const meta = document.querySelector('meta[name="viewport"]');
    if (meta && !/user-scalable/.test(meta.getAttribute("content") || "")) {
      meta.setAttribute("content", `${meta.getAttribute("content")}, maximum-scale=1, user-scalable=no`);
    }

    let browser: BrowserPlugin | null = null;
    void import("@capacitor/core").then(({ registerPlugin }) => {
      browser = registerPlugin<BrowserPlugin>("Browser");
      void registerPlugin<KeyboardPlugin>("Keyboard").setAccessoryBarVisible({ isVisible: false }).catch(() => {});
    });

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || !browser || a.hasAttribute("download")) return;
      const to = new URL(a.href, location.href);
      if (to.protocol !== "https:" && to.protocol !== "http:") return; // mailto:, tel: go to the phone's apps
      if (to.origin === location.origin) return;
      e.preventDefault();
      const dark = html.getAttribute("data-theme") === "dark" || (html.getAttribute("data-theme") !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
      void browser.open({ url: to.href, presentationStyle: "popover", toolbarColor: dark ? "#0e0f11" : "#ffffff" }).catch(() => {
        location.href = to.href;
      });
    };
    document.addEventListener("click", onClick, true);

    // Called by the native pull-to-refresh. A chat (full-screen overlay) has its own scroll: no reload there.
    const w = window as unknown as { __politiquePull?: () => boolean };
    w.__politiquePull = () => {
      if (html.classList.contains("chat-open")) return false;
      haptic();
      router.refresh();
      return true;
    };

    return () => {
      document.removeEventListener("click", onClick, true);
      delete w.__politiquePull;
    };
  }, [router]);

  return null;
}

