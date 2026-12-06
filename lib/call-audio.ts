"use client";

import { isNativeApp } from "@/lib/native";

/**
 * Where call sound goes, on the iPhone app (PolitiqueShell.callAudio, mobile/ios/App/App/PolitiqueShellPlugin.swift).
 * Browsers and older app builds answer null: the speaker and mic-mode buttons are then hidden.
 */
export type AudioRoute = { speaker: boolean; external: boolean; output: string; micMode: "standard" | "voiceIsolation" | "wideSpectrum" };
type Shell = { callAudio(o: { action: string; on?: boolean }): Promise<AudioRoute> };

// Boxed: a Capacitor plugin proxy is "thenable", so a promise must never resolve to it directly.
let shell: Promise<{ p: Shell } | null> | null = null;
function plugin() {
  if (!isNativeApp() || !/iPhone|iPad|iPod/.test(navigator.userAgent)) return Promise.resolve(null);
  shell ??= import("@capacitor/core").then(({ registerPlugin }) => ({ p: registerPlugin<Shell>("PolitiqueShell") })).catch(() => null);
  return shell;
}

export async function callAudio(action: "state" | "speaker" | "picker" | "micModes", on?: boolean): Promise<AudioRoute | null> {
  const s = await plugin();
  if (!s) return null;
  try {
    return await s.p.callAudio({ action, on });
  } catch {
    return null; // an app build from before this method
  }
}
