"use client";

/**
 * A light tap felt in the hand: the native Taptic Engine in the iPhone and Android apps
 * (Haptics plugin shipped in mobile/), a short vibration on Android browsers, nothing elsewhere.
 * Fire-and-forget: never awaited, never throws.
 */
type Style = "LIGHT" | "MEDIUM";
type HapticsPlugin = { impact: (o: { style: Style }) => Promise<void>; selectionChanged?: () => Promise<void> };

let plugin: Promise<HapticsPlugin | null> | null = null;

function native(): Promise<HapticsPlugin | null> {
  if (plugin) return plugin;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; isPluginAvailable?: (n: string) => boolean } }).Capacitor;
  if (!cap?.isNativePlatform?.() || cap.isPluginAvailable?.("Haptics") === false) return (plugin = Promise.resolve(null));
  plugin = import("@capacitor/core").then(({ registerPlugin }) => registerPlugin<HapticsPlugin>("Haptics")).catch(() => null);
  return plugin;
}

export function haptic(style: Style = "LIGHT") {
  if (typeof window === "undefined") return;
  void native()
    .then((h) => {
      if (h) return h.impact({ style });
      if (typeof navigator.vibrate === "function") navigator.vibrate(style === "LIGHT" ? 8 : 12);
    })
    .catch(() => {});
}
