import type { Metadata } from "next";
import Link from "next/link";
import { canPublishService } from "@/app/components/everyday";
import { PostJobForm } from "@/app/components/jobs";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return {
    title: fr ? "Publier une offre" : "Post an offer",
    description: fr
      ? "Publiez gratuitement vos offres d'emploi et de stage en Côte d'Ivoire, candidatures avec CV. Réservé aux comptes vérifiés, contre les fausses offres."
      : "Post your job and internship offers in Côte d'Ivoire for free and receive applications with CVs. Verified accounts only, against fake offers.",
    alternates: { canonical: "/demarches/emplois/publier" },
  };
}

/** Posting an offer: the form for verified accounts, and for the others the three steps to the badge. */
export default async function PostJobPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const steps = fr
    ? [
        ["Demandez le badge vérifié", "Dans Paramètres, choisissez « Institution » et indiquez le nom de votre entreprise ou organisme."],
        ["Joignez un justificatif", "Registre de commerce (RCCM), déclaration fiscale d'existence, ou récépissé pour une association."],
        ["Publiez vos offres", "Dès que le badge est accordé, vous publiez et recevez les candidatures ici, avec CV."],
      ]
    : [
        ["Ask for the verified badge", "In Settings, choose “Institution” and give the name of your company or organisation."],
        ["Attach a proof", "Trade register (RCCM), tax existence declaration, or the receipt of an association."],
        ["Post your offers", "Once the badge is granted, you post and receive applications here, with CVs."],
      ];
  return (
    <>
      <PageHeader title={fr ? "Publier une offre" : "Post an offer"} back="/demarches/emplois" />
      {canPublishService(viewer) ? (
        <PostJobForm lang={lang} organisation={viewer!.display_name} />
      ) : (
        <div className="px-4 py-5">
          <p className="text-[15px] leading-relaxed text-ink/90">
            {fr
              ? "Pour protéger les candidats des fausses offres, seuls les comptes vérifiés publient des offres d'emploi. La vérification est gratuite."
              : "To protect applicants from fake offers, only verified accounts post jobs. Verification is free."}
          </p>
          <ol className="mt-4 space-y-3">
            {steps.map(([t, d], i) => (
              <li key={t} className="card flex gap-3 p-4">
                <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-green-soft text-[14px] font-bold text-green-deep">{i + 1}</span>
                <span><span className="block text-[15px] font-bold">{t}</span><span className="block text-[13.5px] leading-snug text-muted">{d}</span></span>
              </li>
            ))}
          </ol>
          <Link href={viewer ? "/parametres#verification" : "/connexion?next=/demarches/emplois/publier"} className="btn-primary mt-5 flex h-12 items-center justify-center gap-2 text-[16px]">
            <I.shield className="h-[18px] w-[18px]" />{viewer ? (fr ? "Demander le badge vérifié" : "Ask for the verified badge") : fr ? "Se connecter" : "Sign in"}
          </Link>
        </div>
      )}
    </>
  );
}
