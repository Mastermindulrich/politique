import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { communeLabel } from "@/lib/ci-geo";
import { getMyPrivate } from "@/lib/data/people";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return {
    title: fr ? "Élections" : "Elections",
    description: fr
      ? "Élections en Côte d'Ivoire : où en est la liste électorale, vérifier son inscription, retrouver ses élus actuels. Sources officielles indiquées."
      : "Elections in Côte d'Ivoire: where the electoral list stands, check your registration, find your current officials. Official sources given.",
  };
}

/**
 * Where elections stand and what a voter can do now. Checked 2 December 2026: the CEI was
 * dissolved on 6 May 2026 and the revision of the electoral list waits for the new body.
 * Update this page when the new body publishes its calendar.
 */
const STATUS_SOURCE = "https://connectionivoirienne.net/2026/10/31/cote-divoire-la-revision-de-la-liste-electorale-suspendue-a-lapres-cei/";

export default async function ElectionsPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const priv = viewer ? await getMyPrivate() : null;
  const place = communeLabel(priv?.vote_commune_id, lang);

  return (
    <>
      <PageHeader title={fr ? "Élections" : "Elections"} back="/demarches" />
      <section className="border-b border-line px-4 py-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-orange">{fr ? "Où en est-on ?" : "Where things stand"}</p>
        <div className="mt-2 rounded-2xl border border-orange/40 bg-orange/5 p-3.5 text-[14px] leading-relaxed">
          {fr
            ? "La Commission électorale indépendante (CEI) a été dissoute le 6 mai 2026. La révision de la liste électorale est suspendue jusqu'à l'installation du nouvel organe chargé des élections. Nous publierons ici son calendrier dès qu'il sera officiel."
            : "The Independent Electoral Commission (CEI) was dissolved on 6 May 2026. The revision of the electoral list is on hold until the new electoral body is in place. We will publish its calendar here as soon as it is official."}
          <a href={STATUS_SOURCE} target="_blank" rel="noopener noreferrer" className="mt-1 block text-[12px] font-semibold text-green-deep hover:underline">{fr ? "Source, 31 octobre 2026" : "Source, 31 October 2026"} ↗</a>
        </div>
      </section>
      <section className="border-b border-line px-4 py-4">
        <h2 className="section-title">{fr ? "Ce que vous pouvez faire maintenant" : "What you can do now"}</h2>
        <ul className="mt-3 space-y-2">
          <li>
            <a href="https://www.cei.ci/liste-electorale-definitive-2025/" target="_blank" rel="noopener noreferrer" className="tap-row card flex items-center gap-3 p-3.5">
              <I.ballot className="h-5 w-5 flex-none text-green-deep" />
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{fr ? "Vérifier mon inscription" : "Check my registration"} ↗</span><span className="block text-[13px] text-muted">{fr ? "Liste électorale définitive 2025, sur le site de la CEI" : "Final 2025 electoral list, on the CEI site"}</span></span>
            </a>
          </li>
          <li>
            <Link href="/demarches/carte-electeur" className="tap-row card flex items-center gap-3 p-3.5">
              <I.file className="h-5 w-5 flex-none text-green-deep" />
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{fr ? "S'inscrire sur la liste électorale" : "Register to vote"}</span><span className="block text-[13px] text-muted">{fr ? "Les pièces à préparer pour la prochaine révision" : "The documents to prepare for the next revision"}</span></span>
            </Link>
          </li>
          <li>
            <Link href="/demarches/rappels" className="tap-row card flex items-center gap-3 p-3.5">
              <I.clock className="h-5 w-5 flex-none text-green-deep" />
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{fr ? "Garder ma CNI à jour" : "Keep my ID card valid"}</span><span className="block text-[13px] text-muted">{fr ? "Une CNI valide est demandée pour s'inscrire et voter. Ajoutez un rappel." : "A valid ID is needed to register and vote. Add a reminder."}</span></span>
            </Link>
          </li>
        </ul>
      </section>
      <section className="px-4 py-4">
        <h2 className="section-title">{fr ? "Mes élus actuels" : "My current officials"}</h2>
        <p className="mt-1 text-[14px] text-muted">
          {place ? (fr ? `Vous votez à ${place.commune}. ` : `You vote in ${place.commune}. `) : ""}
          {fr ? "Retrouvez les élus de votre lieu de vote, leurs promesses et leurs réponses." : "See the officials for where you vote, their promises and their answers."}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href={viewer ? "/ma-commune" : "/inscription"} className="btn-soft btn-sm">{fr ? "Ma commune" : "My commune"}</Link>
          <Link href="/elus" className="btn-ghost btn-sm">{fr ? "Tous les élus" : "All officials"}</Link>
        </div>
      </section>
    </>
  );
}
