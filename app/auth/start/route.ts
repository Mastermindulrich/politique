import { NextResponse, type NextRequest } from "next/server";

/**
 * First stop of "Continue with Google / Apple" in the iPhone and Android apps.
 *
 * iOS asks "POLITIQUE wants to use <domain> to sign in" before opening the system sign-in sheet,
 * and names the domain of the first address the sheet loads. Starting here shows
 * www.politique-ci.com instead of the database's own address (…supabase.co), which looked
 * untrustworthy. This page only forwards to the sign-in address the app was given; it accepts
 * nothing but our Supabase project and the Google / Apple sign-in pages, so it can never be
 * used to send someone elsewhere.
 */
const PROVIDER_HOSTS = ["accounts.google.com", "appleid.apple.com"];

function allowed(raw: string | null): URL | null {
  if (!raw) return null;
  let to: URL;
  try {
    to = new URL(raw);
  } catch {
    return null;
  }
  if (to.protocol !== "https:" || to.username || to.password) return null;
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (supabase) {
    const base = new URL(supabase);
    if (to.host === base.host && to.pathname.startsWith("/auth/v1/")) return to;
  }
  return PROVIDER_HOSTS.includes(to.host) ? to : null;
}

export function GET(req: NextRequest) {
  const to = allowed(req.nextUrl.searchParams.get("to"));
  if (!to) return NextResponse.redirect(new URL("/connexion?erreur=fournisseur", req.url));
  const res = NextResponse.redirect(to, 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}
