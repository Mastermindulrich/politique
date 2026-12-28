import { unstable_cache } from "next/cache";
import { must, orNull } from "@/lib/must-read";
import { cache } from "react";
import { createPublicClient, supabaseConfigured } from "@/lib/supabase/server";

/** Site-wide switches the owner controls from the control center. */
export const FEATURES = ["signups_open", "posting", "interactions", "messages", "interpellations", "promises", "ideas", "barometer", "media_uploads", "verification_requests", "lives"] as const;
export type Feature = (typeof FEATURES)[number];

export type Announcement = { fr: string; en: string; tone: "info" | "warning" };
/**
 * The minimum build of the iPhone and Android apps (0 = no minimum) and where to update. A phone
 * below its minimum shows a screen it cannot close (app/components/shell/app-update.tsx).
 */
export type AppUpdate = { ios_min: number; android_min: number; ios_url: string; android_url: string };
/** Lives (0028): the owner's monthly cap in GB sent to viewers (0 = none) and the best picture height. */
export type LiveLimits = { monthly_gb: number; max_height: 720 | 1080 };
export type SiteSettings = Record<Feature, boolean> & { maintenance: boolean; announcement: Announcement; app_update: AppUpdate; live_limits: LiveLimits };

/** TestFlight's own app (the update button is there) and the Play Store page. */
export const DEFAULT_UPDATE_URLS = {
  // Opens the TestFlight app on POLITIQUE (App Store Connect app id 6842193181). After the App
  // Store launch: https://apps.apple.com/app/id6842193181
  ios: "itms-beta://beta.itunes.apple.com/v1/app/6842193181",
  android: "https://play.google.com/store/apps/details?id=com.politiqueci.app",
} as const;

const DEFAULTS: SiteSettings = {
  signups_open: true, posting: true, interactions: true, messages: true, interpellations: true, promises: true,
  ideas: true, barometer: true, media_uploads: true, verification_requests: true, lives: true, maintenance: false,
  announcement: { fr: "", en: "", tone: "info" },
  app_update: { ios_min: 0, android_min: 0, ios_url: DEFAULT_UPDATE_URLS.ios, android_url: DEFAULT_UPDATE_URLS.android },
  // Below Cloudflare's 1,000 free GB, leaving room for calls.
  live_limits: { monthly_gb: 900, max_height: 1080 },
};

const wholeNumber = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const link = (v: unknown, fallback: string) => (typeof v === "string" && /^(https:\/\/|itms-beta:\/\/|itms-apps:\/\/|market:\/\/)/.test(v.trim()) ? v.trim() : fallback);

export const SETTINGS_TAG = "site-settings";

/**
 * The switches are the same for everyone, so they are kept in the server cache instead of
 * being read from the database on every page. The owner's actions clear the cache at once
 * (revalidateTag); the 30 seconds only cover a change made straight in the database.
 * Missing rows fall back to "on", so a fresh database behaves normally.
 */
const readSettings = unstable_cache(
  async (): Promise<SiteSettings> => {
    // A failed read must not switch back on what the owner switched off: throwing keeps the last
    // settings read (unstable_cache serves them while it cannot renew them).
    const { data } = must(await createPublicClient().from("site_settings").select("key, value"), "site settings");
    const out: SiteSettings = { ...DEFAULTS, announcement: { ...DEFAULTS.announcement }, app_update: { ...DEFAULTS.app_update }, live_limits: { ...DEFAULTS.live_limits } };
    for (const row of (data ?? []) as { key: string; value: unknown }[]) {
      if (row.key === "announcement" && row.value && typeof row.value === "object") {
        const a = row.value as Partial<Announcement>;
        out.announcement = { fr: a.fr ?? "", en: a.en ?? "", tone: a.tone === "warning" ? "warning" : "info" };
      } else if (row.key === "app_update" && row.value && typeof row.value === "object") {
        const u = row.value as Record<string, unknown>;
        out.app_update = {
          ios_min: wholeNumber(u.ios_min),
          android_min: wholeNumber(u.android_min),
          ios_url: link(u.ios_url, DEFAULT_UPDATE_URLS.ios),
          android_url: link(u.android_url, DEFAULT_UPDATE_URLS.android),
        };
      } else if (row.key === "live_limits" && row.value && typeof row.value === "object") {
        const l = row.value as Record<string, unknown>;
        out.live_limits = { monthly_gb: typeof l.monthly_gb === "number" && l.monthly_gb >= 0 ? Math.floor(l.monthly_gb) : DEFAULTS.live_limits.monthly_gb, max_height: l.max_height === 720 ? 720 : 1080 };
      } else if (row.key in out && typeof row.value === "boolean") {
        (out as Record<string, unknown>)[row.key] = row.value;
      }
    }
    return out;
  },
  ["site-settings"],
  { revalidate: 30, tags: [SETTINGS_TAG] },
);

export const getSettings = cache(async (): Promise<SiteSettings> => (supabaseConfigured ? ((await orNull(readSettings())) ?? DEFAULTS) : DEFAULTS));

/** Whether a feature is usable by this viewer: staff keep everything, like the database rules. */
export function allowed(s: SiteSettings, f: Feature, staff: boolean) {
  return staff || (s[f] && !s.maintenance);
}
