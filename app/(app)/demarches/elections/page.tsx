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
 * Where elections stand and what a voter can do now. Checked 1 January 2027: the CEI was
 * dissolved on 6 May 2026, the government adopted a draft Electoral Code on 16 December 2026 and
 * the President announced on 31 December that it goes to Parliament in 2027.
 * Update this page when Parliament votes, then when a review of the list is announced.
 */
const STATUS_SOURCES = [
  { u: "https://www.presidence.ci/communiques-ministres/communique-du-conseil-des-ministres-du-mercredi-16-decembre-2026/", fr: "Communiqué du Conseil des ministres, 16 décembre 2026", en: "Council of Ministers statement, 16 December 2026" },
  { u: "https://aip.ci/cote-divoire-aip-le-nouveau-code-electoral-confie-le-recensement-des-votes-a-des-commissions-presidees-par-des-magistrats-conseil-des-ministres", fr: "AIP : ce que prévoit le projet", en: "AIP: what the draft provides (in French)" },
  { u: "https://news.abidjan.net/articles/750658/cote-divoire-le-projet-de-reforme-du-dispositif-electoral-sera-soumis-au-parlement-en-2027-alassane-ouattara", fr: "Abidjan.net, 31 décembre 2026", en: "Abidjan.net, 31 December 2026 (in French)" },
];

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
          <p>
            {fr
              ? "La Commission électorale indépendante (CEI) a été dissoute le 6 mai 2026. Le 16 décembre, le gouvernement a adopté un projet de Code électoral, qui doit être soumis au Parlement en 2027."
              : "The Independent Electoral Commission (CEI) was dissolved on 6 May 2026. On 16 December the government adopted a draft Electoral Code, due before Parliament in 2027."}
          </p>
          <p className="mt-2">{fr ? "S'il est voté tel quel :" : "If it is passed as it stands:"}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>{fr ? "une administration chargée des élections, rattachée au ministère de l'Intérieur, préparera les scrutins et la liste électorale ;" : "an administration in charge of elections, under the Ministry of the Interior, will prepare the polls and the electoral list;"}</li>
            <li>{fr ? "une Commission nationale de recensement des votes, présidée par des magistrats, comptera et proclamera les résultats ;" : "a National Vote Counting Commission, chaired by magistrates, will compile and announce the results;"}</li>
            <li>{fr ? "le droit de vote et les modes de scrutin ne changent pas." : "the right to vote and the voting systems do not change."}</li>
          </ul>
          <p className="mt-2">{fr ? "Aucune date de révision de la liste électorale n'est annoncée. Nous la publierons ici dès qu'elle sera officielle." : "No date has been announced for the revision of the electoral list. We will publish it here as soon as it is official."}</p>
          <p className="mt-2 text-[12px] text-muted">{fr ? "Vérifié le 1er janvier 2027. Sources :" : "Checked on 1 January 2027. Sources:"}</p>
          {STATUS_SOURCES.map((s) => (
            <a key={s.u} href={s.u} target="_blank" rel="noopener noreferrer" className="block py-1 text-[12px] font-semibold text-green-deep hover:underline">{fr ? s.fr : s.en} ↗</a>
          ))}
        </div>
      </section>
      <section className="border-b border-line px-4 py-4">
        <h2 className="section-title">{fr ? "Ce que vous pouvez faire maintenant" : "What you can do now"}</h2>
        <ul className="mt-3 space-y-2">
          <li>
            <a href="https://www.cei.ci/liste-electorale-definitive-2025/" target="_blank" rel="noopener noreferrer" className="tap-row card flex items-center gap-3 p-3.5">
              <I.ballot className="h-5 w-5 flex-none text-green-deep" />
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{fr ? "Vérifier mon inscription" : "Check my registration"} ↗</span><span className="block text-[13px] text-muted">{fr ? "Liste électorale définitive 2025, sur le site de l'ancienne CEI" : "Final 2025 electoral list, on the former CEI's site"}</span></span>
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
