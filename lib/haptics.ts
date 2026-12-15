"use client";

/**
 * A tap felt in the hand.
 *
 * iPhone: our own shell plugin (mobile/ios/App/App/PolitiqueShellPlugin.swift). It keeps the
 * feedback generators awake, which the stock Haptics plugin does not: a generator built for one
 * tap and thrown away often produces nothing at all, which is why the app felt dead before.
 * Android: the Haptics plugin, or the browser's own vibration.
 * iPhone browsers: nothing is possible, Apple gives web pages no access to the Taptic Engine.
 *
 * Fire-and-forget: never awaited, never throws.
 */
type Style =
  | "light"
  | "medium"
  | "heavy"
  | "rigid"
  | "selection"
  | "success"
  | "warning"
  | "error";

type ShellPlugin = {
  haptic: (o: { style: Style }) => Promise<void>;
  primeHaptics: () => Promise<void>;
};
type HapticsPlugin = {
  impact: (o: { style: "LIGHT" | "MEDIUM" | "HEAVY" }) => Promise<void>;
  selectionStart?: () => Promise<void>;
  selectionChanged?: () => Promise<void>;
  notification?: (o: { type: "SUCCESS" | "WARNING" | "ERROR" }) => Promise<void>;
  vibrate?: (o: { duration: number }) => Promise<void>;
};

type Bridge = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
};

/** How long the phone buzzes when only the browser's vibration is available (Android). */
const WEB_MS: Record<Style, number | number[]> = {
  light: 8,
  medium: 14,
  heavy: 22,
  rigid: 12,
  selection: 6,
  success: [12, 60, 12],
  warning: [18, 70, 18],
  error: [24, 60, 24, 60, 24],
};

const IMPACT: Record<string, "LIGHT" | "MEDIUM" | "HEAVY"> = {
  light: "LIGHT",
  selection: "LIGHT",
  rigid: "MEDIUM",
  medium: "MEDIUM",
  heavy: "HEAVY",
  success: "MEDIUM",
  warning: "MEDIUM",
  error: "HEAVY",
};

function bridge(): Bridge | undefined {
  return (window as unknown as { Capacitor?: Bridge }).Capacitor;
}

let engine: Promise<((style: Style) => void) | null> | null = null;

/**
 * The one way to reach the phone, worked out once. Nothing here asks the bridge whether a plugin
 * "is available": that answer can be wrong, and a wrong no left the whole app silent for ever.
 * Each route is simply tried, and the first that answers is kept.
 */
/** Chrome refuses (and logs an error for) a buzz before the first tap on the page, e.g. a
 * sheet that opens by itself on /partager: skip it until the person has touched the page. */
function webVibrate(style: Style) {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ua && !ua.hasBeenActive) return;
  navigator.vibrate(WEB_MS[style]);
}

function resolve(): Promise<((style: Style) => void) | null> {
  if (engine) return engine;
  const cap = bridge();
  const isNative = Boolean(cap?.isNativePlatform?.());

  if (!isNative) {
    const canVibrate =
      typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
    engine = Promise.resolve(
      canVibrate ? (style: Style) => webVibrate(style) : null,
    );
    return engine;
  }

  engine = import("@capacitor/core")
    .then(({ registerPlugin }) => {
      const shell = registerPlugin<ShellPlugin>("PolitiqueShell");
      const stock = registerPlugin<HapticsPlugin>("Haptics");
      // Wake the Taptic Engine now, so the very first tap is felt too.
      void shell.primeHaptics?.().catch(() => {});

      return (style: Style) => {
        void shell
          .haptic({ style })
          .catch(() => {
            // Android, or an older build of the app: the standard plugin.
            if (style === "selection" && stock.selectionChanged)
              return stock.selectionChanged();
            if (
              (style === "success" || style === "warning" || style === "error") &&
              stock.notification
            )
              return stock.notification({
                type: style.toUpperCase() as "SUCCESS" | "WARNING" | "ERROR",
              });
            return stock.impact({ style: IMPACT[style] });
          })
          .catch(() => {
            webVibrate(style);
          });
      };
    })
    .catch(() => null);
  return engine;
}

/**
 * One tap. `light` for ordinary taps, `selection` when moving through a list or a tab strip,
 * `medium` when something opens or closes, `success`/`warning`/`error` for an outcome, and
 * `heavy` for something you cannot undo.
 */
export function haptic(style: Style = "light") {
  if (typeof window === "undefined") return;
  void resolve()
    .then((fire) => fire?.(style))
    .catch(() => {});
}

/** True where a tap can actually be felt, so settings can say so honestly. */
export async function hapticsAvailable(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  return Boolean(await resolve());
}
