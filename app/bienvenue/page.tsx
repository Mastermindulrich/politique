import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { redirect } from "next/navigation";
import { Wordmark } from "../components/wordmark";
import { getMyPrivate } from "@/lib/data/people";
import { createClient, getViewer } from "@/lib/supabase/server";
import { signOut } from "@/lib/actions";
import { WelcomeForm } from "./welcome-form";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Où votez-vous ?" : "Where do you vote?", robots: { index: false } };
}
export const dynamic = "force-dynamic";

/**
 * Every account must say where it votes before using the app. People who signed up
 * through the normal form already did; this catches accounts created any other way.
 */
export default async function WelcomePage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const priv = await getMyPrivate();
  const askPlace = !priv?.vote_region_id && viewer.account_type !== "institution" && viewer.account_type !== "media";
  const askName = Boolean(viewer.needs_name);
  if (!askPlace && !askName) redirect("/ma-commune");
  const lang = viewer.lang;
  // A brand-new account opened with Google or Apple: maybe the person already had one under
  // another e-mail address. Tell them how to reach it before they set this one up.
  const { data: auth } = await (await createClient()).auth.getUser();
  const viaProvider = askPlace && ["google", "apple"].includes(String(auth.user?.app_metadata?.provider)) && (auth.user?.identities?.length ?? 0) === 1;
  return (
    <div className="flex min-h-[100dvh] flex-col bg-paper">
      {/* The safe area sits above the bar, never inside it: a fixed height with the inset as
          padding leaves no room for the row and pushes the wordmark under the clock. */}
      <header className="border-b border-line bg-card" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <div className="flex h-14 items-center justify-center">
          <span aria-label="POLITIQUE"><Wordmark /></span>
        </div>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-8 sm:py-12" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 2rem)" }}>
        <div className="rounded-3xl border border-line bg-card p-6 sm:p-8">
          <h1 className="font-display text-[26px] font-bold leading-tight">{askPlace ? (lang === "fr" ? "Où votez-vous ?" : "Where do you vote?") : lang === "fr" ? "Comment vous appelez-vous ?" : "What is your name?"}</h1>
          {askPlace && <p className="mt-2 text-[15px] leading-relaxed text-muted">
            {lang === "fr"
              ? "POLITIQUE vous relie aux élus de l'endroit où vous votez : votre maire, votre député, votre conseil régional."
              : "POLITIQUE links you to the officials of the place where you vote: your mayor, your MP, your regional council."}
          </p>}
          {!askPlace && <p className="mt-2 text-[15px] leading-relaxed text-muted">{lang === "fr" ? "Votre nom s'affiche sur votre profil et vos publications, pour que vos proches et vos élus vous reconnaissent." : "Your name shows on your profile and posts, so people and officials can recognise you."}</p>}
          <div className="mt-5"><WelcomeForm lang={lang} askName={askName} askPlace={askPlace} /></div>
          {viaProvider && (
            <form action={signOut} className="mt-5 rounded-2xl bg-paper px-4 py-3 text-[14px] leading-relaxed text-muted">
              {lang === "fr"
                ? "Vous aviez déjà un compte POLITIQUE avec une autre adresse e-mail ? "
                : "Already had a POLITIQUE account under another e-mail address? "}
              <button type="submit" className="font-semibold text-green-deep underline-offset-2 hover:underline">
                {lang === "fr" ? "Connectez-vous avec cette adresse" : "Log in with that address"}
              </button>
              {lang === "fr" ? ", puis liez Google ou Apple dans Paramètres > Compte et connexion." : ", then link Google or Apple in Settings > Account and sign-in."}
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
