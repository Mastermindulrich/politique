import { unstable_cache } from "next/cache";
import { createPublicClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";

/**
 * Lists that are the same for many visitors, asked once a minute for all of them instead of once
 * per page. The side column is on every page, so search engines reading the 783 official pages
 * asked for the same four suggestions thousands of times a day.
 *
 * A failed read throws: the last good list stays, rather than an empty one for a minute.
 */
export type Trend = { tag: string; posts_24h: number; posts_total: number };

/** What is being talked about in a commune (null = the whole country). */
export const trendsIn = unstable_cache(
  async (cid: number | null, lim: number): Promise<Trend[]> => {
    const { data, error } = await createPublicClient().rpc("trending_hashtags", { cid, lim });
    if (error) throw new Error(error.message);
    return (data ?? []) as Trend[];
  },
  ["trends-in"],
  { revalidate: 60 },
);

/** "Who to follow" for someone who is not signed in. A member's list is their own: never this one. */
export const visitorSuggestions = unstable_cache(
  async (): Promise<Profile[]> => {
    const { data, error } = await createPublicClient().rpc("suggested_profiles", { lim: 4 });
    if (error) throw new Error(error.message);
    return (data ?? []) as Profile[];
  },
  ["visitor-suggestions"],
  { revalidate: 60 },
);
