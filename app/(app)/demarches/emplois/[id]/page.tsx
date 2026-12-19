import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApplicantCard, ApplyForm, ReportJob, SaveJob, ShareJob, ToggleOffer, WithdrawApplication, type Applicant } from "@/app/components/jobs";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { opportunityById } from "@/lib/data/everyday";
import { APPLICATION_LABEL, OPPORTUNITY_LABEL, contactEmail, contactPhone, postedAgo, type JobReportReason, type OpportunityApplication } from "@/lib/everyday";
import { formatDate } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";
import { DeadlineChip, jobPlace } from "../browser";
import { contractLabel, offerOpen } from "@/lib/everyday";
import { clipDescription } from "@/lib/meta-text";

const APPLY_HOW_EN: Record<string, string> = { "Candidature en ligne sur Emploi.ci : bouton « Postuler », CV en PDF ou Word. Aucun frais à payer.": "Apply online on Emploi.ci with the “Postuler” (Apply) button, CV in PDF or Word. There is nothing to pay.", "Candidature sur Educarriere : ouvrir l'offre et suivre la procédure donnée par l'employeur. Aucun frais à payer.": "Apply on Educarriere: open the offer and follow the employer's instructions. There is nothing to pay." };
const CLOSED_REASON_EN: Record<string, string> = { "N'apparaît plus sur le site source": "It no longer appears on the source website", "Date limite dépassée": "The deadline has passed", "Fermée par la modération": "Closed by moderators", "Fermée par l'employeur": "Closed by the employer", "Signalée fermée par plusieurs membres": "Reported as filled by several members" };

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const o = await opportunityById(await createClient(), id);
  if (!o) return { title: "Offre", robots: { index: false, follow: true } };
  // A closed offer leaves search results (job boards' rule: no dead offers in Google), the page stays for links.
  return {
    title: `${o.title} · ${o.organisation}`,
    description: clipDescription(o.description),
    alternates: { canonical: `/demarches/emplois/${o.id}` },
    ...(offerOpen(o) ? {} : { robots: { index: false, follow: true } }),
  };
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="min-w-0">
      <dt className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted">{label}</dt>
      <dd className="mt-0.5 text-[14.5px] font-semibold leading-snug">{value}</dd>
    </div>
  );
}

/** One offer: the facts, how to apply, and one clear action. Its employer also sees who applied. */
export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const supabase = await createClient();
  const o = await opportunityById(supabase, id);
  if (!o) notFound();

  const mine = Boolean(viewer && o.author_id === viewer.id);
  const mod = Boolean(viewer && (viewer.is_moderator || viewer.is_admin || viewer.is_owner));
  const [savedRes, reportRes, myAppRes, canRes, userRes, appsRes] = await Promise.all([
    viewer ? supabase.from("opportunity_saves").select("opportunity_id").eq("user_id", viewer.id).eq("opportunity_id", o.id).maybeSingle() : null,
    viewer ? supabase.from("opportunity_reports").select("reason").eq("user_id", viewer.id).eq("opportunity_id", o.id).maybeSingle() : null,
    viewer && o.in_app_apply && !mine ? supabase.from("opportunity_applications").select("*").eq("applicant_id", viewer.id).eq("opportunity_id", o.id).maybeSingle() : null,
    viewer && o.in_app_apply && !mine ? supabase.rpc("can_apply_jobs") : null,
    viewer && o.in_app_apply && !mine ? supabase.auth.getUser() : null,
    mine ? supabase.from("opportunity_applications").select("*").eq("opportunity_id", o.id).order("created_at", { ascending: false }).limit(200) : null,
  ]);
  const myApp = (myAppRes?.data as OpportunityApplication | null) ?? null;
  const apps = ((appsRes?.data ?? []) as OpportunityApplication[]);
  let applicants: Applicant[] = [];
  if (apps.length) {
    const { data: people } = await supabase.from("profiles").select("id, handle, display_name").in("id", apps.map((a) => a.applicant_id));
    const by = new Map((people ?? []).map((p: { id: string; handle: string; display_name: string }) => [p.id, p]));
    applicants = apps.map((a) => ({ id: a.id, name: by.get(a.applicant_id)?.display_name ?? "—", handle: by.get(a.applicant_id)?.handle ?? "", message: a.message, phone: a.phone, cvName: a.cv_name, status: a.status, at: formatDate(a.created_at, lang) }));
  }

  const open = offerOpen(o);
  const tel = contactPhone(o.contact);
  const mail = contactEmail(o.contact);
  const indexed = Boolean(o.external_id);
  const phone = userRes?.data.user?.phone ? `+${userRes.data.user.phone.replace(/^\+/, "")}` : null;

  return (
    <>
      <PageHeader title={OPPORTUNITY_LABEL[o.kind][lang]} back="/demarches/emplois" notHeading />
      <article className="px-4 pb-6 pt-4">
        {!open && (
          <p className="mb-4 flex items-start gap-2 rounded-2xl bg-orange-soft px-3.5 py-3 text-[14px] font-semibold leading-snug text-orange">
            <I.alert className="mt-0.5 h-[18px] w-[18px] flex-none" />
            {fr ? "Cette offre est fermée." : "This offer is closed."}{o.closed_reason ? ` ${fr ? o.closed_reason : CLOSED_REASON_EN[o.closed_reason] ?? o.closed_reason}.` : ""}
          </p>
        )}
        <p className="text-[13px] font-semibold text-muted">{jobPlace(o, fr)} · {postedAgo(o, lang)}</p>
        <h1 className="mt-1 font-display text-[24px] font-bold leading-tight tracking-[-0.01em]">{o.title}</h1>
        <p className="mt-1 text-[16px] font-semibold text-muted">{o.organisation}</p>
        <p className="mt-2.5 flex flex-wrap gap-1.5">
          {o.in_app_apply && <span className="chip bg-green-soft text-green-deep"><I.check className="h-3 w-3" />{fr ? "Employeur vérifié" : "Verified employer"}</span>}
          <DeadlineChip deadline={o.deadline} lang={lang} />
        </p>

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3.5 rounded-[22px] border border-line/70 p-4">
          <Fact label={fr ? "Contrat" : "Contract"} value={o.contract ? contractLabel(o.contract, lang) : o.contract} />
          <Fact label={fr ? "Salaire" : "Pay"} value={o.salary} />
          <Fact label={fr ? "Études" : "Education"} value={o.education} />
          <Fact label={fr ? "Expérience" : "Experience"} value={o.experience} />
          <Fact label={fr ? "Lieu" : "Place"} value={o.place} />
          <Fact label={fr ? "Date limite" : "Deadline"} value={o.deadline ? formatDate(o.deadline, lang) : null} />
        </dl>

        {o.description && (
          <section className="mt-5">
            <h2 className="section-title">{indexed ? (fr ? "En bref" : "In short") : fr ? "Le poste" : "The position"}</h2>
            <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed text-ink/90">{o.description}</p>
            {indexed && o.source_url && <p className="mt-2 text-[13.5px] text-muted">{fr ? `Ceci est un extrait. L'annonce complète est sur ${o.source_label}.` : `This is an excerpt. The full ad is on ${o.source_label}.`}</p>}
          </section>
        )}

        <section className="mt-5">
          <h2 className="section-title">{fr ? "Comment postuler" : "How to apply"}</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-ink/90">
            {(o.apply_how && (fr ? o.apply_how : APPLY_HOW_EN[o.apply_how] ?? o.apply_how))
              ?? (o.in_app_apply ? (fr ? "Directement ici : quelques mots, votre numéro et votre CV. L'employeur vous répond dans POLITIQUE." : "Right here: a few words, your number and your CV. The employer answers you in POLITIQUE.")
                : o.url ? (fr ? "En ligne, sur la page de l'employeur." : "Online, on the employer's page.")
                  : fr ? "En contactant l'employeur avec les coordonnées ci-dessous." : "By contacting the employer with the details below.")}
          </p>
          {o.contact && !tel && !mail && <p className="mt-2 text-[15px] font-semibold">{o.contact}</p>}

          <div className="mt-3.5 space-y-2.5">
            {mine ? null : !open ? null : o.in_app_apply ? (
              myApp ? (
                <div className="card p-4">
                  <p className="flex items-center gap-2 text-[15px] font-bold"><I.check className="h-[18px] w-[18px] text-green-deep" />{fr ? "Candidature envoyée" : "Application sent"}</p>
                  <p className="mt-1 text-[14px] text-muted">{fr ? "Suivi :" : "Status:"} <strong className="text-ink">{APPLICATION_LABEL[myApp.status][lang]}</strong> · {formatDate(myApp.created_at, lang)}</p>
                  <p className="mt-2.5"><WithdrawApplication id={o.id} lang={lang} /></p>
                </div>
              ) : !viewer ? (
                <Link href={`/connexion?next=/demarches/emplois/${o.id}`} className="btn-primary flex h-12 w-full items-center justify-center text-[16px]">{fr ? "Se connecter pour postuler" : "Sign in to apply"}</Link>
              ) : canRes?.data ? (
                <ApplyForm id={o.id} organisation={o.organisation} userId={viewer.id} phone={phone} lang={lang} />
              ) : (
                <div className="card p-4">
                  <p className="text-[15px] font-bold">{fr ? "Confirmez votre numéro pour postuler" : "Confirm your number to apply"}</p>
                  <p className="mt-1 text-[14px] leading-relaxed text-muted">{fr ? "Un code par SMS, une seule fois. Les employeurs savent ainsi qu'une vraie personne leur écrit, et peuvent vous rappeler." : "One SMS code, once. Employers then know a real person is writing, and can call you back."}</p>
                  <Link href="/parametres#compte" className="btn-primary mt-3 inline-flex h-11 items-center">{fr ? "Confirmer mon numéro" : "Confirm my number"}</Link>
                </div>
              )
            ) : (
              <>
                {o.url && <a href={o.url} target="_blank" rel="noopener noreferrer" className="btn-primary flex h-12 w-full items-center justify-center text-[16px]">{indexed && o.source_label ? (fr ? `Postuler sur ${o.source_label}` : `Apply on ${o.source_label}`) : fr ? "Postuler" : "Apply"} ↗</a>}
                {tel && <a href={`tel:${tel}`} className={`${o.url ? "btn-ghost" : "btn-primary"} flex h-12 w-full items-center justify-center gap-2 text-[16px]`}><I.phone className="h-[18px] w-[18px]" />{fr ? "Appeler" : "Call"} {o.contact?.match(/[\d+][\d\s.-]{8,}/)?.[0]?.trim()}</a>}
                {mail && <a href={`mailto:${mail}?subject=${encodeURIComponent(o.title)}`} className={`${o.url || tel ? "btn-ghost" : "btn-primary"} flex h-12 w-full items-center justify-center gap-2 text-[16px]`}><I.mail className="h-[18px] w-[18px]" />{mail}</a>}
              </>
            )}
            <div className="flex gap-2">
              <SaveJob id={o.id} saved={Boolean(savedRes?.data)} signedIn={Boolean(viewer)} lang={lang} wide />
              <ShareJob id={o.id} title={`${o.title} · ${o.organisation}`} lang={lang} signedIn={Boolean(viewer)} />
            </div>
          </div>
        </section>

        <p className="mt-5 flex items-start gap-2.5 rounded-2xl bg-green-soft px-3.5 py-3 text-[13.5px] leading-relaxed text-ink/90">
          <I.shield className="mt-0.5 h-[18px] w-[18px] flex-none text-green-deep" />
          {fr ? "Ne payez jamais pour postuler ou être embauché : ni frais de dossier, ni formation, ni caution." : "Never pay to apply or be hired: no fees, no training, no deposit."}
        </p>

        {(o.source_label || o.source_url) && (
          <p className="mt-4 text-[13.5px] text-muted">
            {fr ? "Source :" : "Source:"}{" "}
            {o.source_url ? <a href={o.source_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-green-deep">{o.source_label ?? o.source_url} ↗</a> : o.source_label}
            {o.external_id ? (fr ? " · relue chaque jour" : " · re-read every day") : ""}
          </p>
        )}
        {!mine && <div className="mt-4 border-t border-line pt-4"><ReportJob id={o.id} reported={(reportRes?.data?.reason as JobReportReason) ?? null} signedIn={Boolean(viewer)} lang={lang} /></div>}
      </article>

      {(mine || mod) && (
        <section className="border-t border-line">
          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
            <h2 className="section-title">{mine ? (fr ? `Candidatures (${o.applications_count})` : `Applications (${o.applications_count})`) : fr ? "Modération" : "Moderation"}</h2>
            <ToggleOffer id={o.id} open={o.status === "open"} lang={lang} />
          </div>
          {mod && o.reports_count > 0 && <p className="px-4 pb-3 text-[13.5px] font-semibold text-orange">{o.reports_count} {fr ? "signalement(s) de membres" : "member report(s)"}</p>}
          {mine && (applicants.length ? (
            <ul className="divide-y divide-line border-t border-line">{applicants.map((a) => <ApplicantCard key={a.id} a={a} lang={lang} />)}</ul>
          ) : (
            <p className="px-4 pb-6 text-[14px] leading-relaxed text-muted">{o.in_app_apply ? (fr ? "Pas encore de candidature. Vous recevez une notification à chaque nouvelle candidature." : "No application yet. You get a notification for each new one.") : fr ? "Les candidats postulent hors de POLITIQUE pour cette offre." : "Applicants apply outside POLITIQUE for this offer."}</p>
          ))}
        </section>
      )}
    </>
  );
}
