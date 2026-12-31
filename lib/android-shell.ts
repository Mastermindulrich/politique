"use client";

import { androidBuild, isNativeApp } from "@/lib/native";

/**
 * The Android app's own plugin (mobile/android/.../PolitiqueShellPlugin.java), from the second
 * version of the Android shell on (user agent "PolitiqueAndroid/2"). The first Android builds do
 * not have it: every caller gets null there and leaves things as they were.
 *
 * The iPhone has a plugin of the same name with the methods the two share (setTheme, haptic,
 * setDeviceToken, requestReview, openSettings, callAudio); the ones below that it lacks are Android's.
 */
export type AndroidShell = {
  setTheme(o: { dark: boolean }): Promise<void>;
  setDeviceToken(o: { token: string; lang?: string }): Promise<{ changed?: boolean }>;
  /** Google Play's own update sheet, over the app. `started` false: no update there, open the store page. */
  update(): Promise<{ started: boolean }>;
  /** "autostart": the phone maker's own auto-start screen (Tecno, Infinix, itel, Xiaomi, Oppo, Vivo, Huawei). */
  openSettings(o: { page: "notifications" | "fullscreen" | "autostart" | "" }): Promise<{ opened: boolean }>;
  /**
   * What this phone allows: notifications, calls over the lock screen, running in the background.
   * `autostart` (later builds): the maker has an auto-start screen; Android cannot say whether
   * the switch on it is on. `startMs`: process created to first page loading, on this launch.
   */
  info(): Promise<{ sdk: number; notifications: boolean; fullScreen: boolean; batteryUnrestricted: boolean; maker: string; model?: string; autostart?: boolean; lowRam?: boolean; startMs?: number; webview?: string }>;
  /** True on the app's first screen with nothing open: back then leaves the app, drawn by Android itself. */
  backState(o: { root: boolean }): Promise<void>;
  /**
   * A call is on (or over). Android then keeps the microphone alive behind other apps, shows the
   * call in the status bar with a hang-up button, and lets a video call float in a small window.
   * `ringing`: the page shows an incoming call (`call`: which one). `small`: the call is a small
   * window over the rest of the app, which a locked phone must not show. (Both: later builds.)
   * `background` false: the phone refused, the call only lasts while the app is on screen.
   */
  callState(o: { active: boolean; video?: boolean; name?: string; url?: string; ringing?: boolean; call?: string; small?: boolean }): Promise<{ background: boolean }>;
};

// Boxed: a Capacitor plugin proxy is "thenable", so a promise must never resolve to it directly.
let box: Promise<{ shell: AndroidShell } | null> | null = null;

export function androidShell(): Promise<{ shell: AndroidShell } | null> {
  if (typeof window === "undefined" || !isNativeApp() || androidBuild() < 2) return Promise.resolve(null);
  box ??= import("@capacitor/core").then(({ registerPlugin }) => ({ shell: registerPlugin<AndroidShell>("PolitiqueShell") })).catch(() => null);
  return box;
}
