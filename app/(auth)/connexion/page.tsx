import type { Metadata } from "next";
import Link from "next/link";
import { t as dict } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { supabaseConfigured } from "@/lib/supabase/server";
import { safePath } from "@/lib/join";
import { phoneLoginEnabled } from "@/lib/sms";
import { LoginForm } from "./login-form";
import { OAuthButtons } from "../oauth-buttons";
import { enabledProviders } from "@/lib/oauth-config";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Se connecter" : "Log in", robots: { index: false } };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; erreur?: string }> }) {
  const { next, erreur } = await searchParams;
  const lang = await getLang();
  const t = dict(lang);
  const safeNext = safePath(next);
  return (
    <>
      <h1 className="font-display text-[26px] font-bold leading-tight">{t.auth.loginTitle}</h1>
      {erreur && <p role="alert" className="mt-3 rounded-2xl bg-orange-soft px-4 py-3 text-[14px] font-medium text-orange">{errorText(erreur, lang)}</p>}
      {supabaseConfigured ? (
        <div className="mt-6">
          <OAuthButtons lang={lang} next={safeNext} enabled={enabledProviders()} />
          <LoginForm lang={lang} next={safeNext} phoneEnabled={phoneLoginEnabled()} />
        </div>
      ) : (
        <p className="mt-4 text-[15px] text-muted">{t.auth.notConfigured}</p>
      )}
      <p className="mt-6 border-t border-line pt-5 text-[14px] text-muted">
        {t.auth.noAccount} <Link href="/inscription" className="font-semibold text-green-deep hover:underline">{t.auth.signupTitle}</Link>
      </p>
    </>
  );
}

/** What went wrong on the way back from an e-mail link or from Google / Apple (/auth/confirm). */
function errorText(code: string, lang: "fr" | "en") {
  const fr = lang === "fr";
  switch (code) {
    case "annule":
      return fr ? "Connexion annulée. Vous pouvez réessayer, ou recevoir un code par e-mail." : "Sign-in cancelled. Try again, or get a code by email.";
    case "ferme":
      return fr ? "Les inscriptions sont momentanément fermées. Si vous avez déjà un compte, connectez-vous avec l'adresse e-mail de ce compte." : "Sign-ups are closed for the moment. If you already have an account, log in with that account's email address.";
    case "fournisseur":
      return fr ? "Google ou Apple n'a pas pu confirmer votre identité. Réessayez, ou recevez un code par e-mail." : "Google or Apple could not confirm who you are. Try again, or get a code by email.";
    default:
      return fr ? "Ce lien a expiré. Demandez un nouveau code." : "This link has expired. Ask for a new code.";
  }
}
