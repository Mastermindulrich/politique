"use client";

import { useLayoutEffect } from "react";
import { BOOT_PREFS } from "@/lib/boot-prefs";

/**
 * Sets the head script's marks again once React has drawn the page (lib/boot-prefs.ts).
 *
 * When the first render does not match the page the server sent (a hydration error, React #418),
 * React draws the whole page again and puts back the <html> element's attributes as the server
 * wrote them: `in-app`, `android`, the theme and the language were gone. Inside the app that meant
 * the website look, and no handling of links, notification taps or the in-app browser sheet
 * (in-app.tsx waits for `in-app`). Seen on Android phones whose web view is never updated (Chrome
 * 83, Android 11): every page, every time. Running the same script once more after the page is
 * drawn brings them back, whatever caused the mismatch, before in-app.tsx looks for them.
 */
export function BootPrefs() {
  useLayoutEffect(() => {
    const s = document.createElement("script");
    s.text = BOOT_PREFS;
    document.head.appendChild(s);
    s.remove();
  }, []);
  return null;
}
