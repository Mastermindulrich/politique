import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

// Explore, the officials directory, profiles, posts and the idea box stay readable signed out.
// Members' own pages (their notes, going live, their applications) answer a visitor with a real
// redirect here instead of a page that only redirects once it streams: search engines saw those as
// indexable empty pages (tests/page-metadata.test.mjs).
const PROTECTED = ["/accueil", "/notifications", "/messages", "/mes-elus", "/parametres", "/admin", "/signets", "/barometre", "/bienvenue", "/notes", "/direct/nouveau", "/demarches/emplois/mon-espace"];
// Members-only pages whose sub-pages stay public (on-duty pharmacies, prices, useful numbers...).
const PROTECTED_EXACT = ["/ma-commune", "/demarches/rappels"];
const AUTH_PAGES = ["/connexion", "/inscription", "/rejoindre"];
// Inside the iPhone and Android apps there is no website to browse: someone who is not signed in
// gets the join screen and nothing else. The stores require the rules and the privacy notice to
// stay reachable from there, and /auth carries the link sent by e-mail.
// /api: the widgets and the share sheet call with the app's user agent and a device token, no cookie.
const OPEN_IN_APP = ["/api", "/rejoindre", "/connexion", "/inscription", "/regles", "/confidentialite", "/auth"];
// The landing pages are static: members are sent to their feed from here instead.
const LANDING = ["/", "/en"];

const within = (path: string, list: string[]) => list.some((p) => path === p || path.startsWith(p + "/"));

// Old address: pages move to the main domain (path and query kept). /api stays served here
// so callers that do not follow redirects (the database's push dispatcher, webhooks) keep working.
const OLD_HOSTS = ["politique.prototypex.org"];
const MAIN_HOST = "www.politique-ci.com";

export async function middleware(req: NextRequest) {
  const host = (req.headers.get("host") || "").toLowerCase();
  // Apple fetches the universal-link file on each associated domain and does not follow redirects.
  if (OLD_HOSTS.includes(host) && !req.nextUrl.pathname.startsWith("/api/") && !req.nextUrl.pathname.startsWith("/.well-known/")) {
    const to = new URL(req.nextUrl.pathname + req.nextUrl.search, `https://${MAIN_HOST}`);
    return NextResponse.redirect(to, 308);
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let res = NextResponse.next({ request: req });
  if (!url || !key) return res;

  const path = req.nextUrl.pathname;
  const toLogin = () => {
    const to = req.nextUrl.clone();
    to.pathname = "/connexion";
    to.search = "";
    to.searchParams.set("next", path);
    return NextResponse.redirect(to);
  };

  // A visitor reaching a members' page is invited to join (sign-up first, log-in second)
  // rather than dropped on a bare login form.
  const toJoin = () => {
    if (path === "/bienvenue") return toLogin();
    const to = req.nextUrl.clone();
    to.pathname = "/rejoindre";
    to.search = "";
    to.searchParams.set("next", path + req.nextUrl.search);
    return NextResponse.redirect(to);
  };

  const inApp = (req.headers.get("user-agent") || "").includes("PolitiqueApp");

  // Visitors carry no session cookie: nothing to check or refresh, so no network call.
  const hasSession = req.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
  if (!hasSession) {
    // In the app, every other address leads to the join screen (see OPEN_IN_APP).
    if (inApp && !within(path, OPEN_IN_APP)) return LANDING.includes(path) ? NextResponse.redirect(new URL("/rejoindre", req.url)) : toJoin();
    // A visitor who chose English gets the English landing page.
    if (path === "/" && req.cookies.get("lang")?.value === "en") {
      const to = req.nextUrl.clone();
      to.pathname = "/en";
      return NextResponse.redirect(to);
    }
    return within(path, PROTECTED) || PROTECTED_EXACT.includes(path) ? toJoin() : res;
  }

  // Fast path: a session token that is still valid for a while needs no refresh, so the
  // redirects below can be decided from the cookie alone, with no call to Supabase (which
  // sits in another continent from most members: each call adds a long round trip to every
  // page). This is only routing: pages still prove who is asking through the database's
  // row level security, so a forged cookie gets nothing but an empty page and a redirect.
  // A page found no member behind this session (account deleted, or never finished joining) and
  // sent the person to sign in with ?stale=1: the cookie is dropped and the sign-in page shown.
  // Without this the cookie alone sent them back to /accueil, which sent them here, in a loop.
  if (within(path, AUTH_PAGES) && req.nextUrl.searchParams.has("stale")) {
    const to = req.nextUrl.clone();
    to.searchParams.delete("stale");
    const out = NextResponse.redirect(to);
    for (const c of req.cookies.getAll()) {
      if (c.name.startsWith("sb-") && /-auth-token(\.\d+)?$/.test(c.name) || /-auth-token-code-verifier$/.test(c.name)) out.cookies.set(c.name, "", { path: "/", maxAge: 0 });
    }
    return out;
  }

  const fresh = freshSession(req);
  if (fresh) {
    if (within(path, AUTH_PAGES) || LANDING.includes(path)) {
      const to = req.nextUrl.clone();
      to.pathname = "/accueil";
      to.search = "";
      return NextResponse.redirect(to);
    }
    return res;
  }

  const supabase = createServerClient(url, key, {
    // The auth server not answering must not hold every page: 8 s, then decide without it.
    global: { fetch: (input, init) => fetch(input, init?.signal ? init : { ...init, signal: AbortSignal.timeout(8000) }) },
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });

  // Refreshes the session cookie when it is about to expire, and checks the token's
  // signature (locally when the project signs with public keys). Do not remove.
  const { data, error } = await supabase.auth.getClaims();
  // Could not reach the auth server (network, timeout, outage): that says nothing about the
  // session, so the page decides with the cookie it has rather than sending a member to sign in.
  const unreachable = error && (error.name === "AuthRetryableFetchError" || !("status" in error) || !error.status || (error.status as number) >= 500);
  if (unreachable) return res;
  const signedIn = Boolean(data?.claims?.sub);

  // The session has run out: in the app that means the join screen again, not a public page.
  if (!signedIn && inApp && !within(path, OPEN_IN_APP))
    return withCookies(LANDING.includes(path) ? NextResponse.redirect(new URL("/rejoindre", req.url)) : toJoin(), res);
  if (!signedIn && (within(path, PROTECTED) || PROTECTED_EXACT.includes(path))) return withCookies(toLogin(), res);
  if (signedIn && (within(path, AUTH_PAGES) || LANDING.includes(path))) {
    const to = req.nextUrl.clone();
    to.pathname = "/accueil";
    to.search = "";
    return withCookies(NextResponse.redirect(to), res);
  }
  return res;
}

/**
 * True when the session cookie holds an access token that expires more than two minutes
 * from now. The token is read, not verified (see above). @supabase/ssr stores the session
 * as "base64-<base64url JSON>", possibly split over chunks named <name>.0, <name>.1, ...
 */
function freshSession(req: NextRequest): boolean {
  try {
    const all = req.cookies.getAll().filter((c) => c.name.startsWith("sb-") && /-auth-token(\.\d+)?$/.test(c.name));
    if (!all.length) return false;
    const base = all[0].name.replace(/\.\d+$/, "");
    const whole = req.cookies.get(base)?.value ?? all
      .filter((c) => c.name.startsWith(base + "."))
      .sort((a, b) => Number(a.name.slice(base.length + 1)) - Number(b.name.slice(base.length + 1)))
      .map((c) => c.value)
      .join("");
    const json = whole.startsWith("base64-") ? fromB64url(whole.slice(7)) : whole;
    const token: unknown = JSON.parse(json)?.access_token;
    if (typeof token !== "string") return false;
    const claims = JSON.parse(fromB64url(token.split(".")[1]));
    return typeof claims?.sub === "string" && typeof claims?.exp === "number" && claims.exp * 1000 - Date.now() > 120_000;
  } catch {
    return false;
  }
}

function fromB64url(s: string) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}

/** Keeps a refreshed (or cleared) session cookie when the answer is a redirect. */
function withCookies(to: NextResponse, from: NextResponse) {
  from.cookies.getAll().forEach((c) => to.cookies.set(c));
  return to;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|opengraph-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2|pdf|zip|html|json)$).*)"],
};
