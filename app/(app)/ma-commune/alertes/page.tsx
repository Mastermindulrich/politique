import type { Metadata } from "next";
import { AlertCard, canPublishService } from "@/app/components/everyday";
import { CommunePicker } from "../commune-picker";
import { AlertForm, CancelAlertButton } from "@/app/components/everyday-forms";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { communeById } from "@/lib/ci-geo";
import { activeAlerts } from "@/lib/data/everyday";
import { getLang } from "@/lib/lang";
import { createClient, getViewer, getViewerPrivate } from "@/lib/supabase/server";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return {
    title: fr ? "Alertes" : "Alerts",
    description: fr
      ? "Coupures d'eau ou d'électricité, inondations, routes fermées en Côte d'Ivoire : les alertes en cours des mairies et services publics, avec leur source."
      : "Water or power cuts, floods, closed roads in Côte d'Ivoire: current alerts from town halls and public services, always with their source.",
    alternates: { canonical: "/ma-commune/alertes" },
  };
}

/** Current alerts for a commune and the whole country: water and power cuts, floods, roads. */
export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ commune?: string }> }) {
  const { commune } = await searchParams;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const priv = viewer ? await getViewerPrivate() : null;
  const asked = commune === "" ? null : commune && communeById.has(Number(commune)) ? Number(commune) : undefined;
  const cid = asked === undefined ? priv?.vote_commune_id ?? null : asked;
  const supabase = await createClient();
  const alerts = await activeAlerts(supabase, cid, 40);
  const mod = Boolean(viewer && (viewer.is_moderator || viewer.is_admin || viewer.is_owner));
  let official = false;
  if (viewer && cid && !canPublishService(viewer)) {
    const { data } = await supabase.from("officials").select("id").eq("commune_id", cid).or(`profile_id.eq.${viewer.id},personal_profile_id.eq.${viewer.id}`).limit(1);
    official = Boolean(data?.length);
  }
  const canPublish = canPublishService(viewer) || official;

  return (
    <>
      <PageHeader title={fr ? "Alertes" : "Alerts"} subtitle={cid ? communeById.get(cid)?.name : undefined} back="/ma-commune" />
      <div className="space-y-3 border-b border-line px-4 py-3.5">
        <p className="text-[14px] leading-relaxed text-muted">
          {fr ? "Coupures d'eau ou d'électricité, inondations, routes fermées : publiées par la mairie, les élus, les services publics vérifiés et la modération, toujours avec leur source." : "Water or power cuts, floods, closed roads: published by the town hall, officials, verified public services and moderators, always with their source."}
        </p>
        <CommunePicker action="/ma-commune/alertes" communeId={cid} lang={lang} allLabel={fr ? "Tout le pays" : "Whole country"} />
      </div>
      {canPublish && <div className="border-b border-line px-4 py-3"><AlertForm communeId={cid} lang={lang} national={mod} /></div>}
      {alerts.length === 0 ? (
        <Empty>{fr ? "Aucune alerte en cours." : "No current alert."}</Empty>
      ) : (
        <div className="space-y-2.5 px-4 py-4">
          {alerts.map((a) => (
            <div key={a.id}>
              <AlertCard a={a} lang={lang} />
              {viewer && (mod || a.author_id === viewer.id) && <div className="mt-1 flex justify-end"><CancelAlertButton id={a.id} lang={lang} /></div>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
