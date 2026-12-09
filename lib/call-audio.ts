"use client";

import { androidBuild, isNativeApp } from "@/lib/native";

/**
 * Where call sound goes, in the apps: PolitiqueShell.callAudio on the iPhone
 * (mobile/ios/App/App/PolitiqueShellPlugin.swift) and on Android from its second shell version
 * (mobile/android/.../PolitiqueShellPlugin.java: earpiece, loudspeaker, headset or Bluetooth).
 * Browsers and older app builds answer null: the speaker and mic-mode buttons are then hidden.
 * `micMode` is the iPhone's own (Voice Isolation); Android has no such setting and leaves it out.
 */
export type AudioRoute = { speaker: boolean; external: boolean; output: string; micMode?: "standard" | "voiceIsolation" | "wideSpectrum" };
type Shell = { callAudio(o: { action: string; on?: boolean }): Promise<AudioRoute> };

// Boxed: a Capacitor plugin proxy is "thenable", so a promise must never resolve to it directly.
let shell: Promise<{ p: Shell } | null> | null = null;
function plugin() {
  if (!isNativeApp() || (!/iPhone|iPad|iPod/.test(navigator.userAgent) && androidBuild() < 2)) return Promise.resolve(null);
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
