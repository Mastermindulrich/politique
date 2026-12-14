import { createServerClient } from "@supabase/ssr";
import { createClient as createPlainClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { cache } from "react";
import type { PrivateProfile, Profile } from "@/lib/types";
import { DB_SCHEMA } from "./schema";
import { ACT_COOKIE, ACT_HEADER, isOfficeId, type Acting, type OfficeRole } from "../office-acting";

export const env = {
  url: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
};

export const supabaseConfigured = Boolean(env.url && env.key);

/**
 * fetch with a time limit for database and sign-in calls made by the server. Without one, a
 * database that stops answering held the page (or the action) until the platform killed it, and
 * the person saw a white screen for a minute. Once a call has timed out, the next ones get a
 * shorter limit for a little while, so a page that makes several calls in a row reaches its error
 * screen ("Réessayer") in seconds rather than adding up every limit. Storage transfers (large
 * files) keep no limit.
 */
let lastTimeout = 0;
/** Background and trusted work (daily jobs, account deletion, lives): a longer, fixed limit. */
const slowFetch: typeof fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (init?.signal || url.includes("/storage/v1/")) return fetch(input, init);
  return fetch(input, { ...init, signal: AbortSignal.timeout(20_000) });
};

export const timedFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (init?.signal || url.includes("/storage/v1/")) return fetch(input, init);
  const struggling = Date.now() - lastTimeout < 15_000;
  const ms = struggling ? 3000 : url.includes("/auth/v1/") ? 6000 : 8000;
  try {
    return await fetch(input, { ...init, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    if ((e as Error)?.name === "TimeoutError") lastTimeout = Date.now();
    throw e;
  }
};

export type MyOffice = {
  official_id: string;
  role: OfficeRole;
  accepted: boolean;
  title: string | null;
  mandate: string;
  commune_id: number | null;
  office_id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  verified: boolean;
  invited_at: string | null;
};

/** The offices this member works for, asked once per request with their own account. */
const myOfficesNow = cache(async (): Promise<MyOffice[]> => {
  const { data, error } = await (await bound(null)).rpc("my_offices");
  return error ? [] : ((data ?? []) as MyOffice[]);
});

/** The cookie still names an office this member no longer works for: the page clears it. */
export async function staleActing(): Promise<boolean> {
  const v = (await cookies()).get(ACT_COOKIE)?.value;
  return Boolean(v) && !(await actingOffice());
}

/** The offices this member works for or is invited to (switcher, settings). Signed out: none. */
export async function getMyOffices(): Promise<MyOffice[]> {
  if (!supabaseConfigured || !(await cookies()).getAll().some((c) => c.name.startsWith("sb-"))) return [];
  return myOfficesNow();
}

/**
 * The office account this member is working for (cookie ACT_COOKIE), if they still are: a member
 * removed from the team (or signed out) is back on their own account at the next page, instead
 * of every request being refused. The database checks it again on every request anyway.
 */
export const actingOffice = cache(async (): Promise<string | null> => {
  const v = (await cookies()).get(ACT_COOKIE)?.value;
  if (!isOfficeId(v)) return null;
  return (await myOfficesNow()).some((o) => o.official_id === v && o.accepted) ? v : null;
});

/**
 * Server-side Supabase client bound to the request's cookies (RSC, route handlers, server actions).
 * While the member works for an office account, its requests run as that office (lib/office-acting.ts).
 */
export async function createClient() {
  return bound(await actingOffice());
}

/** The member's own account, even while they work for an office (switching, invitations, their own team). */
export async function createOwnClient() {
  return bound(null);
}

async function bound(office: string | null) {
  const store = await cookies();
  return createServerClient(env.url, env.key, {
    db: { schema: DB_SCHEMA },
    global: { fetch: timedFetch, ...(office ? { headers: { [ACT_HEADER]: office } } : {}) },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Called from a Server Component: cookies are refreshed by the middleware instead.
        }
      },
    },
  });
}

/** Service-role client for trusted server work (account deletion, signed document links). Never ship to the browser. */
export function createServiceClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  return createServerClient(env.url, key, { db: { schema: DB_SCHEMA }, global: { fetch: slowFetch }, cookies: { getAll: () => [], setAll: () => {} } });
}

/**
 * Signed-out client with no cookies, for data that is the same for everyone
 * (site settings, national trends). Safe to use inside a cached function.
 */
export function createPublicClient() {
  return createPlainClient(env.url, env.key, { db: { schema: DB_SCHEMA }, global: { fetch: timedFetch }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

/** The `sub` of a JWT, read without checking it. Only ever used to ask the database, which does check. */
function subOf(token: string | undefined): string | null {
  try {
    const sub = JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString("utf8")).sub;
    return typeof sub === "string" && /^[0-9a-f-]{36}$/i.test(sub) ? sub : null;
  } catch {
    return null;
  }
}

type Me = { profile: Profile; private: PrivateProfile | null; self?: Profile };

/**
 * The signed-in member and their private row, in one trip to the database.
 *
 * Who is asking is decided by the database, not by the cookie: `private_profiles`
 * only ever returns the caller's own row (row level security, user_id = auth.uid()),
 * and the API refuses a forged or expired token before that. So a row coming back
 * proves the session, without a separate call to the auth server on every page.
 * Visitors with no session cookie cost no network call at all.
 */
const getMe = cache(async (): Promise<Me | null> => {
  if (!supabaseConfigured) return null;
  let supabase = await createClient();
  // Reads the cookie only. The middleware has already refreshed it for this request.
  const { data } = await supabase.auth.getSession();
  const uid = subOf(data.session?.access_token);
  if (!uid) return null;

  const mine = async (): Promise<Me | null> => {
    const { data: row, error } = await supabase.from("private_profiles").select("*, profile:profiles!inner(*)").eq("user_id", uid).maybeSingle();
    // A token the database refuses means signed out. Any other failure (network, timeout, database
    // busy) is not "no member": reading it as one sent members to the sign-in page, which sent them
    // straight back (the cookie is still there), in a loop. It goes to the error screen instead,
    // whose "Réessayer" asks again.
    if (error) {
      if (error.code === "PGRST301" || error.code === "PGRST303" || /jwt/i.test(error.message)) return null;
      throw new Error(`viewer: ${error.code ?? ""} ${error.message}`);
    }
    if (!row) return null;
    const { profile, ...priv } = row as PrivateProfile & { profile: Profile };
    return { profile: withOwner(profile), private: priv as PrivateProfile };
  };

  // Working for an office account: the app is the office's (its profile, its voting place), and
  // the member stays known as `acting.by`. Their own display choices (language, theme) stay theirs.
  const office = await actingOffice();
  if (office) {
    const acting = await asOffice(office, uid, supabase);
    if (acting) return acting;
    supabase = await bound(null);
  }

  const me = await mine();
  if (me) return me;

  // Rare path: signed in to the shared auth project but not a POLITIQUE member yet (for
  // example an account made on the other site). Check the session with the auth server,
  // join, then read again; /bienvenue asks where they vote.
  const { data: claims } = await supabase.auth.getClaims();
  if (claims?.claims?.sub !== uid) return null;
  await supabase.rpc("join_politique");
  const joined = await mine();
  if (joined) return joined;
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
  return profile ? { profile: withOwner(profile as Profile), private: null } : null;
});

/**
 * The office this member works for, read through the database (which refuses it the moment they
 * are no longer on the team: the app then falls back to their own account, and the menu clears the
 * cookie). Null when that is not, or no longer, the case.
 */
async function asOffice(office: string, uid: string, own: Awaited<ReturnType<typeof createClient>>): Promise<Me | null> {
  const self = await bound(null);
  const [selfRes, officeRes, offices] = await Promise.all([
    self.from("profiles").select("*").eq("id", uid).maybeSingle(),
    own.from("private_profiles").select("*, profile:profiles!inner(*)").limit(1).maybeSingle(),
    myOfficesNow(),
  ]);
  const me = selfRes.data as Profile | null;
  const row = officeRes.data as (PrivateProfile & { profile: Profile }) | null;
  const mine = offices.find((o) => o.official_id === office && o.accepted);
  if (officeRes.error || !me || !row || !mine || row.user_id === uid) return null;
  const { profile, ...priv } = row;
  const acting: Acting = {
    officialId: office,
    role: mine.role,
    title: mine.title ?? profile.display_name,
    by: { id: me.id, handle: me.handle, display_name: me.display_name, avatar_url: me.avatar_url },
  };
  return {
    profile: { ...profile, is_owner: false, is_admin: false, is_moderator: false, lang: me.lang, theme: me.theme, low_data: me.low_data, acting },
    private: priv as PrivateProfile,
    self: withOwner(me),
  };
}

/** The signed-in user's profile, or null. Cached per request. */
export const getViewer = cache(async (): Promise<Profile | null> => (await getMe())?.profile ?? null);

/**
 * The member themself, never an office they work for: for what belongs to the person and their
 * device (calls, lives, account deletion, the phone's widgets).
 */
export const getSelfViewer = cache(async (): Promise<Profile | null> => {
  const me = await getMe();
  return me ? (me.self ?? me.profile) : null;
});

/** The signed-in member, or null while they work for an office account: for actions an office's team may not take. */
export const getViewerNotActing = cache(async (): Promise<Profile | null> => {
  const me = await getMe();
  return me && !me.profile.acting ? me.profile : null;
});

/** The signed-in user's private row (voting place). Only ever the caller's own. Cached per request. */
export const getViewerPrivate = cache(async (): Promise<PrivateProfile | null> => (await getMe())?.private ?? null);

/** The owner has every admin power; the database's is_admin() says the same. */
const withOwner = (p: Profile): Profile => (p.is_owner ? { ...p, is_admin: true } : p);
