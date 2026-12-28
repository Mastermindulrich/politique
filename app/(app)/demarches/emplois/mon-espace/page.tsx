import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { APPLICATION_LABEL, type Opportunity, type OpportunityApplication } from "@/lib/everyday";
import { formatDate } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { must } from "@/lib/must-read";
import { createClient, getViewer } from "@/lib/supabase/server";
import { JobCard } from "../browser";

export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Mon espace emploi" : "My jobs space" };
}

/** The member's own corner of the jobs board: applications and their status, saved offers, offers posted. */
export default async function MyJobsPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?next=/demarches/emplois/mon-espace");
  const lang = viewer.lang;
  const fr = lang === "fr";
  const supabase = await createClient();
  const [appsRes, savesRes, postedRes] = await Promise.all([
    supabase.from("opportunity_applications").select("*").eq("applicant_id", viewer.id).order("created_at", { ascending: false }).limit(100),
    supabase.from("opportunity_saves").select("opportunity_id, created_at").eq("user_id", viewer.id).order("created_at", { ascending: false }).limit(100),
    supabase.from("opportunities").select("*").eq("author_id", viewer.id).order("created_at", { ascending: false }).limit(100),
  ]);
  must(appsRes, "my applications");
  must(savesRes, "my saved offers");
  must(postedRes, "my offers");
  const apps = (appsRes.data ?? []) as OpportunityApplication[];
  const saveIds = (savesRes.data ?? []).map((r: { opportunity_id: string }) => r.opportunity_id);
  const posted = (postedRes.data ?? []) as Opportunity[];
  const need = [...new Set([...apps.map((a) => a.opportunity_id), ...saveIds])];
  const { data: offers } = need.length ? must(await supabase.from("opportunities").select("*").in("id", need), "offers") : { data: [] };
  const by = new Map(((offers ?? []) as Opportunity[]).map((o) => [o.id, o]));
  const saved = saveIds.map((id: string) => by.get(id)).filter(Boolean) as Opportunity[];
  const empty = !apps.length && !saved.length && !posted.length;

  return (
    <>
      <PageHeader title={fr ? "Mon espace emploi" : "My jobs space"} back="/demarches/emplois" />
      {empty && (
        <div className="px-4 py-10 text-center">
          <p className="text-[15px] leading-relaxed text-muted">{fr ? "Vos candidatures et les offres que vous enregistrez apparaîtront ici." : "Your applications and the offers you save will show here."}</p>
          <Link href="/demarches/emplois" className="btn-primary mt-4 inline-flex">{fr ? "Parcourir les offres" : "Browse offers"}</Link>
        </div>
      )}
      {apps.length > 0 && (
        <section className="border-b border-line">
          <h2 className="section-title px-4 pb-1 pt-4">{fr ? "Mes candidatures" : "My applications"}</h2>
          <ul className="divide-y divide-line">
            {apps.map((a) => {
              const o = by.get(a.opportunity_id);
              return (
                <li key={a.id}>
                  <Link href={`/demarches/emplois/${a.opportunity_id}`} className="tap-row block px-4 py-3.5">
                    <span className="block text-[15.5px] font-bold leading-snug">{o?.title ?? (fr ? "Offre retirée" : "Offer removed")}</span>
                    {o && <span className="block text-[14px] font-semibold text-muted">{o.organisation}</span>}
                    <span className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                      <span className={`chip ${a.status === "declined" ? "bg-line/50 text-muted" : a.status === "sent" ? "bg-line/50 text-ink" : "bg-green-soft text-green-deep"}`}>{APPLICATION_LABEL[a.status][lang]}</span>
                      {formatDate(a.created_at, lang)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {posted.length > 0 && (
        <section className="border-b border-line">
          <div className="flex items-center justify-between px-4 pb-1 pt-4">
            <h2 className="section-title">{fr ? "Mes offres publiées" : "Offers I posted"}</h2>
            <Link href="/demarches/emplois/publier" className="btn-soft btn-sm">{fr ? "Nouvelle offre" : "New offer"}</Link>
          </div>
          <ul className="divide-y divide-line">
            {posted.map((o) => (
              <li key={o.id}>
                <Link href={`/demarches/emplois/${o.id}`} className="tap-row block px-4 py-3.5">
                  <span className="block text-[15.5px] font-bold leading-snug">{o.title}</span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
                    <span className={`chip ${o.status === "open" ? "bg-green-soft text-green-deep" : "bg-line/50 text-muted"}`}>{o.status === "open" ? (fr ? "Ouverte" : "Open") : fr ? "Fermée" : "Closed"}</span>
                    {o.applications_count} {fr ? `candidature${o.applications_count > 1 ? "s" : ""}` : `application${o.applications_count === 1 ? "" : "s"}`}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {saved.length > 0 && (
        <section>
          <h2 className="section-title px-4 pb-1 pt-4">{fr ? "Offres enregistrées" : "Saved offers"}</h2>
          <ul className="divide-y divide-line border-b border-line">
            {saved.map((o) => <JobCard key={o.id} o={o} lang={lang} saved signedIn />)}
          </ul>
        </section>
      )}
    </>
  );
}
