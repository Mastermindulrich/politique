import { NextResponse, type NextRequest } from "next/server";
import { clientNetwork, withinLimits } from "@/lib/rate-limit";

/**
 * "Continue with Google / Apple" in the iPhone and Android apps: where the sign-in sheet opens.
 *
 * Before opening the system sign-in sheet, iOS asks "POLITIQUE wants to use <domain> to sign in"
 * and names the domain of the first address the sheet loads. Supabase's sign-in address
 * (…supabase.co/auth/v1/authorize) only redirects to Google or Apple, but opening the sheet on it
 * made iOS name the database's address, which looked untrustworthy.
 *
 * POST { to }: follows that one redirect on the server and answers { url }, Google's or Apple's
 * own sign-in page, so the question reads "…wants to use google.com to sign in". Supabase keeps
 * the sign-in's state in its database, not in a cookie, so the sheet can start at the provider.
 *
 * GET ?to=: the same hop made by the sheet itself (it then names www.politique-ci.com); the app
 * falls back to it when the POST fails.
 *
 * Both accept nothing but our Supabase project's sign-in address and the Google / Apple sign-in
 * pages, and those only for a sign-in that comes back to our own Supabase project (redirect_uri),
 * so they can never be used to send someone elsewhere, nor to another app's Google / Apple sign-in.
 */
const PROVIDER_HOSTS = ["accounts.google.com", "appleid.apple.com"];

function parse(raw: unknown): URL | null {
  if (typeof raw !== "string" || !raw || raw.length > 4000) return null;
  try {
    const to = new URL(raw);
    return to.protocol === "https:" && !to.username && !to.password ? to : null;
  } catch {
    return null;
  }
}

/** Host of our Supabase project, "" when it is not configured. */
function ourHost() {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").host;
  } catch {
    return "";
  }
}

/** Google's or Apple's sign-in page, for a sign-in that returns to our Supabase project only. */
function isProvider(to: URL) {
  if (!PROVIDER_HOSTS.includes(to.host)) return false;
  const back = parse(to.searchParams.get("redirect_uri"));
  const host = ourHost();
  return Boolean(host && back && back.host === host && back.pathname === "/auth/v1/callback");
}

function isOurs(to: URL) {
  const host = ourHost();
  return Boolean(host) && to.host === host && to.pathname === "/auth/v1/authorize";
}

export function GET(req: NextRequest) {
  const to = parse(req.nextUrl.searchParams.get("to"));
  if (!to || !(isProvider(to) || isOurs(to))) return NextResponse.redirect(new URL("/connexion?erreur=fournisseur", req.url));
  const res = NextResponse.redirect(to, 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { to?: unknown } | null;
  const to = parse(body?.to);
  const json = (url: string | null, status = 200) => NextResponse.json({ url }, { status, headers: { "Cache-Control": "no-store" } });
  if (!to) return json(null, 400);
  // Linking from Settings already gets the provider's own page.
  if (isProvider(to)) return json(to.toString());
  if (!isOurs(to)) return json(null, 400);
  // Each call makes the server ask Supabase once: one network address cannot make it ask without
  // end. Over the limit the app falls back to the GET above, which costs the server nothing.
  if (!(await withinLimits(["auth-start", await clientNetwork(req), 60, 600]))) return json(null, 429);
  try {
    const res = await fetch(to, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(6000) });
    const next = res.status >= 300 && res.status < 400 ? parse(res.headers.get("location")) : null;
    return next && isProvider(next) ? json(next.toString()) : json(null, 502);
  } catch {
    return json(null, 502);
  }
}
