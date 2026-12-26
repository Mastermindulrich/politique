import Link from "next/link";
import { SocialLinks } from "../components/social-links";
import { Wordmark } from "../components/wordmark";
import { getLang } from "@/lib/lang";
import { site } from "@/lib/content";
import { BackButton } from "./back-button";
import { PageTitle } from "./page-title";

export default async function LegalLayout({ children }: { children: React.ReactNode }) {
  const lang = await getLang();
  return (
    <div className="min-h-[100dvh] bg-bg">
      <header className="bar sticky top-0 z-30 border-b">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4">
          <div className="flex min-w-0 items-center">
            <BackButton label={lang === "fr" ? "Retour" : "Back"} />
            {/* In the app this is a page of the app, not of a website: the mark leads nowhere, and
                the bar says where you are, the way every other screen's bar does. */}
            <Link href="/" aria-label="POLITIQUE" className="[html.in-app_&]:pointer-events-none"><Wordmark small /></Link>
            <PageTitle lang={lang} />
          </div>
          <nav className="flex gap-4 text-[14px] font-semibold text-muted [html.in-app_&]:hidden">
            <Link href="/regles" className="hover:text-ink">{lang === "fr" ? "Règles" : "Rules"}</Link>
            <Link href="/confidentialite" className="hover:text-ink">{lang === "fr" ? "Confidentialité" : "Privacy"}</Link>
            <Link href="/jeunes" className="hidden hover:text-ink sm:inline">{lang === "fr" ? "Jeunes et parents" : "Teens and parents"}</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 pt-10 pb-[calc(env(safe-area-inset-bottom)+2.5rem)] sm:pt-14">{children}</main>
      <footer className="border-t border-line [html.in-app_&]:hidden">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-4 text-[13px] text-muted">
          <p>
            © {new Date().getFullYear()} POLITIQUE ·{" "}
            <a href={`mailto:${site.contact}`} className="hover:underline">{site.contact}</a>
          </p>
          <SocialLinks lang={lang} />
        </div>
      </footer>
    </div>
  );
}
