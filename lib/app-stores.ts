import { sharedCache } from "@/lib/shared-cache";

/** Where people download POLITIQUE. Not the "update" links of the control center (lib/settings.ts), which may point at a test build. */
export const APP_STORE_URL = "https://apps.apple.com/app/id6842193181";
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.politiqueci.app";
/** One address for every phone (the QR code, a poster, a message): app/telecharger sends each to its store. */
export const DOWNLOAD_PATH = "/telecharger";

export type PhoneOs = "ios" | "android" | null;

/** The phone behind a request. An iPad that asks for desktop pages says it is a Mac: the page itself tells (lib/boot-prefs.ts). */
export function phoneOs(userAgent: string): PhoneOs {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  return /Android/.test(userAgent) ? "android" : null;
}

const checkPlay = sharedCache(
  async (): Promise<boolean> => {
    // As seen from Côte d'Ivoire: Google answers 404 while the app is not published there.
    const r = await fetch(`${PLAY_STORE_URL}&hl=fr&gl=CI`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) return true;
    if (r.status === 404) return false;
    // Google busy or refusing: says nothing about the app. Thrown, so the last known answer stays.
    throw new Error(`Google Play answered ${r.status}`);
  },
  ["on-google-play"],
  { revalidate: 3600 },
);

/**
 * Whether the Android app is public on Google Play, asked to Google once an hour: the Android card
 * and badge turn themselves on the day it is published, and nobody is ever sent to a missing page.
 */
export async function onGooglePlay(): Promise<boolean> {
  try {
    return await checkPlay();
  } catch {
    return false;
  }
}
