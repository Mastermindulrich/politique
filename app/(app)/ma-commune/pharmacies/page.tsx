import type { Metadata } from "next";
import { cache } from "react";
import { PharmacyRow, SourceNote } from "@/app/components/everyday";
import { CommunePicker } from "../commune-picker";
import { PharmacyImport } from "@/app/components/everyday-forms";
import { PageHeader } from "@/app/components/shell/shell";
import { JsonLd } from "@/app/components/json-ld";
import Link from "next/link";
import { breadcrumbLd, pharmaciesLd } from "@/lib/structured-data";
import { communeById } from "@/lib/ci-geo";
import { nearestCommunes } from "@/lib/commune-coords";
import { pharmaciesNow } from "@/lib/data/everyday";
import { PHARMACY_SOURCE, dutyOver, pharmacyName, type Pharmacy } from "@/lib/everyday";
import { formatDate } from "@/lib/i18n";
import { communeParam, pharmacyMeta } from "@/lib/pharmacy-meta";
import { getLang } from "@/lib/lang";
import { createClient, getViewer, getViewerPrivate } from "@/lib/supabase/server";

// One town asked = its own title, description and address for search engines and shared links
// ("Pharmacies de garde à Bouaké"); see lib/pharmacy-meta.ts.
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ commune?: string }> }): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  const asked = communeParam((await searchParams).commune, (id) => communeById.has(id));
  const town = asked ? { id: asked, name: communeById.get(asked)!.name } : null;
  const mine = town ? (await onDutyNow()).filter((p) => p.commune_id === town.id) : [];
  const m = pharmacyMeta(town, mine.length, fr, mine.length > 0 && mine.every((p) => dutyOver(p.ends_on)));
  return {
    title: m.title,
    description: m.description,
    alternates: { canonical: m.canonical },
    openGraph: { title: m.title, description: m.description, url: m.canonical },
    ...(m.index ? {} : { robots: { index: false, follow: true } }),
  };
}

// The tab title and the page read the same list once per request.
const onDutyNow = cache(async () => pharmaciesNow(await createClient(), null));

/** This week's on-duty pharmacies, by commune, with a call button on each. Public page. */
export default async function PharmaciesPage({ searchParams }: { searchParams: Promise<{ commune?: string }> }) {
  const { commune } = await searchParams;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const priv = viewer ? await getViewerPrivate() : null;
  const asked = communeParam(commune, (id) => communeById.has(id));
  const cid = asked === undefined ? priv?.vote_commune_id ?? null : asked;
  const read = await onDutyNow();
  // The two lists can come out hours apart. Rows off duty since Saturday 8 AM are left out as soon
  // as one new list is in, except for a town whose own list is the late one: its last pharmacies,
  // with a warning, help more than names on duty 200 km away.
  const fresh = read.filter((p) => !dutyOver(p.ends_on));
  const townLate = cid !== null && !fresh.some((p) => p.commune_id === cid) && read.some((p) => p.commune_id === cid);
  const all = fresh.length && !townLate ? fresh : read;
  let rows = cid ? all.filter((p) => p.commune_id === cid) : all;
  // A town with no list of its own: the nearest towns that have one, with how far they are,
  // rather than the whole country's list.
  const near = cid && rows.length === 0 ? nearestCommunes(cid, all.map((p) => p.commune_id).filter((x): x is number => x !== null), 3) : [];
  const km = new Map(near.map((n) => [n.id, n.km]));
  // Only when other towns have a list: with no list anywhere, the one line above says it all.
  const fallback = cid !== null && rows.length === 0 && all.length > 0;
  if (fallback) rows = near.length ? all.filter((p) => p.commune_id !== null && km.has(p.commune_id)) : all;
  // Groups: one per zone of the list, the nearest town first when falling back.
  const groups = new Map<string, Pharmacy[]>();
  const ordered = near.length ? [...rows].sort((a, b) => (km.get(a.commune_id!) ?? 0) - (km.get(b.commune_id!) ?? 0)) : rows;
  for (const p of ordered) groups.set(p.zone, [...(groups.get(p.zone) ?? []), p]);
  const zoneKm = (zone: string) => { const c = groups.get(zone)?.[0]?.commune_id; return c ? km.get(c) : undefined; };
  const week = rows[0] ?? all[0];
  const today = new Date().toISOString().slice(0, 10);
  // Until the new week's list is out, last week's is shown: it still runs until Saturday 8 AM.
  const lastWeek = Boolean(week && week.ends_on < today);
  // After that hour its pharmacies are off duty, and the page must say so first.
  const over = Boolean(week && dutyOver(week.ends_on));
  const towns = new Set(all.map((p) => p.commune_id).filter(Boolean)).size;
  const mod = Boolean(viewer && (viewer.is_moderator || viewer.is_admin || viewer.is_owner));
  const name = cid ? communeById.get(cid)?.name : undefined;

  return (
    <>
      {rows.length > 0 && !over && (
        <JsonLd data={[pharmaciesLd(rows), breadcrumbLd([{ name: fr ? "Ma commune" : "My commune", path: "/ma-commune" }, { name: fr ? "Pharmacies de garde" : "On-duty pharmacies", path: "/ma-commune/pharmacies" }, ...(asked && name && !fallback ? [{ name, path: `/ma-commune/pharmacies?commune=${asked}` }] : [])])]} />
      )}
      <PageHeader title={fr ? "Pharmacies de garde" : "On-duty pharmacies"} subtitle={name} back="/ma-commune" />
      <div className="space-y-3 border-b border-line px-4 py-3.5">
        <p className={`text-[14px] leading-relaxed ${over ? "font-semibold text-ink" : "text-muted"}`}>
          {week
            ? over
              ? fr ? `Attention : la liste de la nouvelle semaine n'est pas encore publiée. Les pharmacies ci-dessous étaient de garde du ${formatDate(week.starts_on, lang)} à ce samedi 8 h et ne le sont plus. Appelez avant de vous déplacer.` : `Please note: the new week's list is not out yet. The pharmacies below were on duty from ${formatDate(week.starts_on, lang)} to 8 AM this Saturday and no longer are. Call before you go.`
              : lastWeek
              ? fr ? `La liste de la nouvelle semaine n'est pas encore publiée. Voici celle du ${formatDate(week.starts_on, lang)} au ${formatDate(week.ends_on, lang)}, en vigueur jusqu'à samedi 8 h. Appelez avant de vous déplacer.` : `The new week's list is not out yet. Here is the one for ${formatDate(week.starts_on, lang)} to ${formatDate(week.ends_on, lang)}, in force until Saturday 8 AM. Call before you go.`
              : fr ? `Semaine du ${formatDate(week.starts_on, lang)} au ${formatDate(week.ends_on, lang)}, dans ${towns} villes et communes. Appelez avant de vous déplacer.` : `Week of ${formatDate(week.starts_on, lang)} to ${formatDate(week.ends_on, lang)}, in ${towns} towns. Call before you go.`
            : fr ? "La liste de cette semaine n'est pas encore publiée. Nous la cherchons toutes les heures le week-end, deux fois par jour en semaine." : "This week's list is not published yet. We look for it every hour at weekends, twice a day on weekdays."}
        </p>
        {(over || !week) && (
          <p className="text-[14px] leading-relaxed text-ink">
            {fr ? "Urgence médicale : " : "Medical emergency: "}
            <a href="tel:185" className="tap font-bold text-green-deep underline">{fr ? "SAMU, 185" : "ambulance (SAMU), 185"}</a>
            {" · "}
            <Link href="/ma-commune/numeros" className="tap font-semibold text-green-deep underline">{fr ? "Autres numéros utiles" : "Other useful numbers"}</Link>
          </p>
        )}
        <CommunePicker action="/ma-commune/pharmacies" communeId={cid} lang={lang} />
        {fallback && (
          <p className="text-[13px] text-orange">
            {near.length
              ? fr ? `Pas de pharmacie de garde publiée pour ${name} cette semaine. Voici les plus proches.` : `No on-duty pharmacy listed for ${name} this week. Here are the nearest.`
              : fr ? "Aucune pharmacie de garde trouvée pour cette commune cette semaine. Voici toute la liste." : "No on-duty pharmacy found for this commune this week. Here is the whole list."}
          </p>
        )}
      </div>
      {/* No rows only happens when no list is in at all, which the line at the top already says. */}
      {rows.length === 0 ? null : (
        [...groups].map(([zone, list]) => (
          <section key={zone} className="border-b border-line">
            <h2 className="flex items-baseline justify-between gap-3 bg-paper/60 px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
              <span>{pharmacyName(zone)}</span>
              {zoneKm(zone) !== undefined && <span className="flex-none normal-case tracking-normal tabular-nums">{fr ? `à ${Math.round(zoneKm(zone)!)} km` : `${Math.round(zoneKm(zone)!)} km away`}</span>}
            </h2>
            <ul className="divide-y divide-line">{list.map((p) => <PharmacyRow key={p.id} p={p} lang={lang} showZone={false} />)}</ul>
          </section>
        ))
      )}
      <SourceNote>
        {fr ? "Source : " : "Source: "}
        <a href={week?.source_url ?? PHARMACY_SOURCE.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-green-deep hover:underline">{week?.source_label ?? PHARMACY_SOURCE.label}</a>
        {fr ? ", listes d'Abidjan et de l'intérieur, relues chaque jour. La garde va du samedi 8 h au samedi suivant 8 h. Distances à vol d'oiseau entre centres-villes. Une erreur ? Signalez-la depuis Ma commune." : ", Abidjan and interior lists, read every day. The duty runs Saturday 8 AM to the next Saturday 8 AM. Distances are straight lines between town centres. Spotted an error? Report it from My commune."}
      </SourceNote>
      {mod && <div className="border-t border-line px-4 py-4"><PharmacyImport lang={lang} /></div>}
    </>
  );
}
