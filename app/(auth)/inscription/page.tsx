import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { TooYoung } from "@/app/components/teen-notes";
import { TOO_YOUNG_COOKIE } from "@/lib/age";
import { t as dict } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { getSettings } from "@/lib/settings";
import { supabaseConfigured } from "@/lib/supabase/server";
import { phoneLoginEnabled } from "@/lib/sms";
import { SignupForm } from "./signup-form";
import { OAuthButtons } from "../oauth-buttons";
import { enabledProviders } from "@/lib/oauth-config";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Créer un compte" : "Create an account", robots: { index: false } };
}

export default async function SignupPage() {
  const lang = await getLang();
  const t = dict(lang);
  const settings = await getSettings();
  // Said to be under 16 less than a day ago on this phone.
  const tooYoung = (await cookies()).has(TOO_YOUNG_COOKIE);
  const closed = !settings.signups_open || settings.maintenance;
  return (
    <>
      <h1 className="font-display text-[26px] font-bold leading-tight">{t.auth.signupTitle}</h1>
      {!supabaseConfigured ? (
        <p className="mt-4 text-[15px] text-muted">{t.auth.notConfigured}</p>
      ) : closed ? (
        <p className="mt-4 text-[15px] text-muted">
          {lang === "fr" ? "Les inscriptions sont momentanément fermées. Revenez un peu plus tard." : "Sign-ups are closed for the moment. Please come back a little later."}
        </p>
      ) : tooYoung ? (
        <div className="mt-5"><TooYoung lang={lang} /></div>
      ) : (
        <div className="mt-5"><SignupForm lang={lang} phoneEnabled={phoneLoginEnabled()} quick={<OAuthButtons lang={lang} next="/accueil" enabled={enabledProviders()} />} /></div>
      )}
      <p className="mt-6 border-t border-line pt-5 text-[14px] text-muted">
        {t.auth.hasAccount} <Link href="/connexion" className="font-semibold text-green-deep hover:underline">{t.auth.loginTitle}</Link>
      </p>
    </>
  );
}
