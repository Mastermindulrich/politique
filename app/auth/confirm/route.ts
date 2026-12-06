import type { EmailOtpType, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { slugify } from "@/lib/ci-geo";
import { cleanName, nameOk } from "@/lib/names";
import { keepAppleToken } from "@/lib/apple-revoke";
import { createClient, createServiceClient, supabaseConfigured } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Landing route for links in auth emails (magic link, sign-up confirmation) and for the way
 * back from "Continue with Google / Apple" (?code=, PKCE). A first sign-in with Google or Apple
 * creates the POLITIQUE profile here, with the name the provider gave when it is a real name;
 * the app then asks where the person votes (/bienvenue), as for every account.
 */
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const next = url.searchParams.get("next");
  const via = url.searchParams.get("via"); // "oauth": Google/Apple sign-in, "link": linking from Settings
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/accueil";
  // `next` may carry its own query and #section: parse it instead of assigning it as a path.
  const dest = new URL(safeNext, url.origin);

  const fail = (reason: "lien" | "annule" | "ferme" | "fournisseur" | "deja") => {
    // Linking from Settings goes back to Settings, with what happened.
    if (via === "link") return NextResponse.redirect(withParam(dest, "liaison", reason));
    const to = new URL("/connexion", url.origin);
    to.searchParams.set("erreur", reason);
    if (next && safeNext === next) to.searchParams.set("next", next);
    return NextResponse.redirect(to);
  };

  if (!supabaseConfigured) return fail("lien");
  const supabase = await createClient();
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    return error ? fail("lien") : NextResponse.redirect(dest);
  }
  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error || !data.user) return fail(via ? "fournisseur" : "lien");
    // Apple's refresh token comes only now: kept to revoke the Apple sign-in at account deletion.
    if (url.searchParams.get("p") === "apple" && data.session?.provider_refresh_token) {
      const admin = createServiceClient();
      if (admin) await keepAppleToken(admin, data.user.id, data.session.provider_refresh_token);
    }
    if (via === "link") return NextResponse.redirect(withParam(dest, "liaison", "ok"));
    const joined = await joinIfNew(supabase, data.user);
    if (!joined) {
      // Sign-ups closed (control centre) and no profile: do not leave a half-made session.
      await supabase.auth.signOut().catch(() => undefined);
      return fail("ferme");
    }
    return NextResponse.redirect(dest);
  }
  // Google or Apple sent the person back without a code: they cancelled, the account is already
  // linked to another POLITIQUE account, or the provider refused.
  const err = url.searchParams.get("error");
  const errCode = url.searchParams.get("error_code") || "";
  if (err) return fail(err === "access_denied" ? "annule" : /identity_already_exists|already/i.test(errCode + " " + (url.searchParams.get("error_description") || "")) ? "deja" : "fournisseur");
  return fail("lien");
}

function withParam(to: URL, key: string, value: string) {
  const out = new URL(to);
  out.searchParams.set(key, value);
  return out;
}

/** True when the person has (or now has) a POLITIQUE profile. */
async function joinIfNew(supabase: Db, user: User): Promise<boolean> {
  const has = async () => {
    const { data } = await supabase.from("profiles").select("id").eq("id", user.id).maybeSingle();
    return Boolean(data);
  };
  if (await has()) return true;
  const meta: Record<string, string> = { lang: (await cookies()).get("lang")?.value === "en" ? "en" : "fr" };
  // Google gives the account's name; Apple only on the very first sign-in, sometimes never.
  const raw = String(user.user_metadata?.full_name || user.user_metadata?.name || "").trim();
  const name = cleanName(raw);
  if (nameOk(name)) {
    meta.display_name = name;
    const handle = await freeHandle(supabase, name);
    if (handle) meta.handle = handle;
  }
  // E-mail sign-ups carry their own metadata (app = politique): join_politique reads it when meta is null.
  const fromSignup = user.user_metadata?.app === "politique";
  await supabase.rpc("join_politique", { meta: fromSignup ? null : meta });
  return has();
}

/** A handle from the name ("Aya Konan" -> aya_konan), with a few digits when it is taken. */
async function freeHandle(supabase: Db, name: string): Promise<string | null> {
  const base = slugify(name).replace(/-/g, "_").replace(/^_+|_+$/g, "").slice(0, 20);
  if (!/^[a-z0-9_]{3,20}$/.test(base)) return null;
  const tries = [base, ...Array.from({ length: 4 }, () => `${base.slice(0, 16)}${Math.floor(10 + Math.random() * 9990)}`)];
  for (const h of tries) {
    const { data, error } = await supabase.rpc("handle_available", { h });
    if (!error && data === true) return h;
  }
  return null; // join_politique then picks u + 12 characters, and the person can change it later
}
