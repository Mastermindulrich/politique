"use client";

/**
 * Apple features of the iPhone app (mobile/ios/App/App/PolitiqueApplePlugin.swift), from app
 * build 1.0.1 on. Every helper answers null when the page is not in that app, the build is older,
 * or the iPhone cannot (no Apple Intelligence, language not installed...): callers then do what
 * the website does. Plugins are reached lazily, and kept inside an object (a Capacitor plugin
 * looks like a promise: see lib/native.ts).
 */

type Caps = { ai: boolean; aiFrench: boolean; translate: boolean; ageRange: boolean; liveActivities: boolean; version: number };
type ApplePlugin = {
  capabilities(): Promise<Caps>;
  summarize(o: { text: string; lang: "fr" | "en"; kind: "replies" | "post" }): Promise<{ text: string }>;
  translate(o: { text: string; from: string; to: string }): Promise<{ text: string }>;
  ageRange(): Promise<{ status: AgeStatus }>;
};
export type AgeStatus = "adult" | "teen" | "under16" | /** builds before 1.0.2: under 18 */ "minor" | "declined" | "unknown" | "unsupported" | "error";

type Cap = { isNativePlatform?: () => boolean; getPlatform?: () => string; isPluginAvailable?: (n: string) => boolean };
const cap = () => (typeof window === "undefined" ? undefined : (window as unknown as { Capacitor?: Cap }).Capacitor);

/** True in an iPhone app build that has the plugin (1.0.1 and later). */
export const hasApple = () => {
  const c = cap();
  return Boolean(c?.isNativePlatform?.() && c.getPlatform?.() === "ios" && c.isPluginAvailable?.("PolitiqueApple"));
};

let box: Promise<{ p: ApplePlugin } | null> | null = null;
const plugin = () =>
  (box ??= hasApple()
    ? import("@capacitor/core").then(({ registerPlugin }) => ({ p: registerPlugin<ApplePlugin>("PolitiqueApple") })).catch(() => null)
    : Promise.resolve(null));

let capsBox: Promise<Caps | null> | null = null;
export function appleCaps(): Promise<Caps | null> {
  return (capsBox ??= plugin().then((b) => (b ? b.p.capabilities().catch(() => null) : null)));
}

/** A neutral summary made on the iPhone by Apple's model, or null. */
export async function summarizeOnDevice(text: string, lang: "fr" | "en", kind: "replies" | "post"): Promise<string | null> {
  const caps = await appleCaps();
  if (!caps?.ai || (lang === "fr" && !caps.aiFrench)) return null;
  const b = await plugin();
  const r = await b?.p.summarize({ text, lang, kind }).catch(() => null);
  const out = r?.text?.trim();
  return out ? out.slice(0, 1200) : null;
}

/** Translated on the iPhone (only when the languages are installed there), or null. */
export async function translateOnDevice(text: string, from: "fr" | "en", to: "fr" | "en"): Promise<string | null> {
  const caps = await appleCaps();
  if (!caps?.translate || from === to) return null;
  const b = await plugin();
  const r = await b?.p.translate({ text, from, to }).catch(() => null);
  return r?.text?.trim() || null;
}

export async function askAgeRange(): Promise<AgeStatus | null> {
  const caps = await appleCaps();
  if (!caps?.ageRange) return null;
  const b = await plugin();
  const r = await b?.p.ageRange().catch(() => null);
  return r?.status ?? null;
}
