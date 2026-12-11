import Link from "next/link";
import { getLang } from "@/lib/lang";
import { Wordmark } from "./components/wordmark";
import { NotFoundSearch } from "./not-found-search";

/** Any address that leads nowhere: say so plainly, in the reader's language, offer a search filled from the address, and the ways back in. */
export default async function NotFound() {
  const fr = (await getLang().catch(() => "fr")) === "fr";
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-paper px-6 text-center">
      <Wordmark />
      <p className="mt-8 font-display text-[44px] font-bold leading-none text-muted">404</p>
      <h1 className="mt-3 font-display text-[24px] font-bold leading-tight text-ink">{fr ? "Cette page n'existe pas ou n'existe plus." : "This page does not exist or is no longer available."}</h1>
      <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-muted">
        {fr ? "Le lien est peut-être incomplet, ou le contenu a été supprimé." : "The link may be incomplete, or the content was deleted."}
      </p>
      <NotFoundSearch fr={fr} />
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Link href="/" className="btn-ghost h-11 px-6">{fr ? "Retour à l'accueil" : "Back to home"}</Link>
        <Link href="/explorer" className="btn-ghost h-11 px-6">{fr ? "Explorer" : "Explore"}</Link>
        <Link href="/elus" className="btn-ghost h-11 px-6">{fr ? "Les élus" : "Officials"}</Link>
      </div>
    </main>
  );
}
