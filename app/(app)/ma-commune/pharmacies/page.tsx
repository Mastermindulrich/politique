import type { Metadata } from "next";
import { PharmacyRow, SourceNote } from "@/app/components/everyday";
import { CommunePicker } from "../commune-picker";
import { PharmacyImport } from "@/app/components/everyday-forms";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { communeById } from "@/lib/ci-geo";
import { pharmaciesNow } from "@/lib/data/everyday";
import { PHARMACY_SOURCE, type Pharmacy } from "@/lib/everyday";
import { formatDate } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { createClient, getViewer, getViewerPrivate } from "@/lib/supabase/server";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Pharmacies de garde" : "On-duty pharmacies" };
}

/** This week's on-duty pharmacies, by commune, with a call button on each. Public page. */
export default async function PharmaciesPage({ searchParams }: { searchParams: Promise<{ commune?: string }> }) {
  const { commune } = await searchParams;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const priv = viewer ? await getViewerPrivate() : null;
  const asked = commune === "" ? null : commune && communeById.has(Number(commune)) ? Number(commune) : undefined;
  const cid = asked === undefined ? priv?.vote_commune_id ?? null : asked;
  const supabase = await createClient();
  let rows = await pharmaciesNow(supabase, cid);
  const fallback = cid !== null && rows.length === 0;
  if (fallback) rows = await pharmaciesNow(supabase, null);
  const groups = new Map<string, Pharmacy[]>();
  for (const p of rows) groups.set(p.zone, [...(groups.get(p.zone) ?? []), p]);
  const week = rows[0];
  const mod = Boolean(viewer && (viewer.is_moderator || viewer.is_admin || viewer.is_owner));

  return (
    <>
      <PageHeader title={fr ? "Pharmacies de garde" : "On-duty pharmacies"} subtitle={cid ? communeById.get(cid)?.name : undefined} back="/ma-commune" />
      <div className="space-y-3 border-b border-line px-4 py-3.5">
        <p className="text-[14px] leading-relaxed text-muted">
          {week
            ? fr ? `Semaine du ${formatDate(week.starts_on, lang)} au ${formatDate(week.ends_on, lang)}. Appelez avant de vous déplacer.` : `Week of ${formatDate(week.starts_on, lang)} to ${formatDate(week.ends_on, lang)}. Call before you go.`
            : fr ? "La liste de cette semaine n'est pas encore disponible." : "This week's list is not available yet."}
        </p>
        <CommunePicker action="/ma-commune/pharmacies" communeId={cid} lang={lang} />
        {/* Only when the whole list has something to show: with no list at all this week, the line above says it once. */}
        {fallback && rows.length > 0 && <p className="text-[13px] text-orange">{fr ? "Aucune pharmacie de garde trouvée pour cette commune cette semaine. Voici toute la liste." : "No on-duty pharmacy found for this commune this week. Here is the whole list."}</p>}
      </div>
      {rows.length === 0 ? (
        <Empty>{fr ? "Revenez un peu plus tard : la liste apparaîtra ici dès sa publication." : "Check back a little later: the list appears here as soon as it is published."}</Empty>
      ) : (
        [...groups].map(([zone, list]) => (
          <section key={zone} className="border-b border-line">
            <h2 className="bg-paper/60 px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{zone}</h2>
            <ul className="divide-y divide-line">{list.map((p) => <PharmacyRow key={p.id} p={p} lang={lang} showZone={false} />)}</ul>
          </section>
        ))
      )}
      <SourceNote>
        {fr ? "Source : " : "Source: "}
        <a href={week?.source_url ?? PHARMACY_SOURCE.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-green-deep hover:underline">{week?.source_label ?? PHARMACY_SOURCE.label}</a>
        {fr ? ". La garde va du samedi 8 h au samedi suivant 8 h. Une erreur ? Signalez-la depuis Ma commune." : ". The duty runs Saturday 8 AM to the next Saturday 8 AM. Spotted an error? Report it from My commune."}
      </SourceNote>
      {mod && <div className="border-t border-line px-4 py-4"><PharmacyImport lang={lang} /></div>}
    </>
  );
}
