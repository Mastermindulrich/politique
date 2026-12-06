import type { Metadata } from "next";
import Form from "next/form";
import { canPublishService } from "@/app/components/everyday";
// The commune picker is shared with the daily-service pages, where it lives.
import { CommunePicker } from "@/app/(app)/ma-commune/commune-picker";
import { OpportunityForm, RemoveOpportunity } from "@/app/components/everyday-forms";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { communeById } from "@/lib/ci-geo";
import { openOpportunities } from "@/lib/data/everyday";
import { OPPORTUNITY_KINDS, OPPORTUNITY_LABEL, OPPORTUNITY_PORTALS, type OpportunityKind } from "@/lib/everyday";
import { formatDate } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { createClient, getViewer, getViewerPrivate } from "@/lib/supabase/server";
// The pill row is shared with the other browse pages, where it lives.
import { Pills } from "@/app/(app)/explorer/pills";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Emplois et concours" : "Jobs and exams" };
}

/** Jobs, public exams, internships and training near the member, posted by verified employers and services. */
export default async function JobsPage({ searchParams }: { searchParams: Promise<{ commune?: string; type?: string; q?: string }> }) {
  const sp = await searchParams;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const priv = viewer ? await getViewerPrivate() : null;
  const asked = sp.commune === "" ? null : sp.commune && communeById.has(Number(sp.commune)) ? Number(sp.commune) : undefined;
  const cid = asked === undefined ? priv?.vote_commune_id ?? null : asked;
  const kind = OPPORTUNITY_KINDS.includes(sp.type as OpportunityKind) ? (sp.type as OpportunityKind) : null;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const supabase = await createClient();
  const rows = await openOpportunities(supabase, { communeId: cid, kind, q });
  const mod = Boolean(viewer && (viewer.is_moderator || viewer.is_admin || viewer.is_owner));
  const base = (k: string | null) => {
    const p = new URLSearchParams();
    if (cid) p.set("commune", String(cid));
    if (k) p.set("type", k);
    if (q) p.set("q", q);
    const s = p.toString();
    return `/demarches/emplois${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <PageHeader title={fr ? "Emplois et concours" : "Jobs and exams"} back="/demarches" />
      <div className="space-y-3 border-b border-line px-4 py-3.5">
        <p className="text-[14px] leading-relaxed text-muted">
          {fr ? "Offres publiées par des employeurs, mairies et services vérifiés, avec leur source. Ne payez jamais pour postuler : signalez toute offre qui le demande." : "Offers posted by verified employers, town halls and services, with their source. Never pay to apply: report any offer that asks you to."}
        </p>
        {/* A search that brings back the matching offers without reloading the document. */}
        <Form action="/demarches/emplois" role="search" className="flex gap-2">
          {cid && <input type="hidden" name="commune" value={cid} />}
          {kind && <input type="hidden" name="type" value={kind} />}
          <input
            name="q"
            type="search"
            defaultValue={q}
            className="input h-11 flex-1"
            placeholder={fr ? "Métier, employeur, lieu" : "Job, employer, place"}
            aria-label={fr ? "Rechercher" : "Search"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          <button type="submit" className="btn-ghost h-11">OK</button>
        </Form>
        <CommunePicker action="/demarches/emplois" communeId={cid} lang={lang} allLabel={fr ? "Tout le pays" : "Whole country"} />
      </div>
      <Pills
        label={fr ? "Type d'offre" : "Offer type"}
        swipe
        className="border-b border-line px-4 py-3"
        items={[
          { href: base(null), label: fr ? "Tout" : "All", on: !kind },
          ...OPPORTUNITY_KINDS.map((k) => ({ href: base(k), label: OPPORTUNITY_LABEL[k][lang], on: kind === k })),
        ]}
      />
      {canPublishService(viewer) && <div className="border-b border-line px-4 py-3"><OpportunityForm lang={lang} /></div>}
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-[14px] text-muted">{fr ? "Aucune offre ouverte ici pour l'instant. Les portails officiels ci-dessous publient les concours et les programmes d'emploi." : "No open offer here yet. The official portals below publish exams and job programmes."}</p>
      ) : (
        <ul className="divide-y divide-line border-b border-line">
          {rows.map((o) => (
            <li key={o.id} className="px-4 py-3.5">
              <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-orange">
                {OPPORTUNITY_LABEL[o.kind][lang]}
                <span className="normal-case tracking-normal text-muted"> · {o.commune_id ? communeById.get(o.commune_id)?.name : fr ? "Tout le pays" : "Whole country"}{o.place ? ` · ${o.place}` : ""}</span>
              </p>
              <h2 className="mt-0.5 text-[16px] font-bold leading-snug">{o.title}</h2>
              <p className="text-[14px] font-semibold text-muted">{o.organisation}</p>
              {o.description && <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-[14px] leading-relaxed text-ink/90">{o.description}</p>}
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px] text-muted">
                {o.deadline && <span className="font-semibold text-ink">{fr ? "Jusqu'au" : "Until"} {formatDate(o.deadline, lang)}</span>}
                {o.url && <a href={o.url} target="_blank" rel="noopener noreferrer" className="btn-soft btn-sm">{fr ? "Postuler" : "Apply"} ↗</a>}
                {o.contact && <span>{o.contact}</span>}
                {o.source_label && <span>{fr ? "Source :" : "Source:"} {o.source_label}</span>}
                {viewer && (mod || o.author_id === viewer.id) && <RemoveOpportunity id={o.id} lang={lang} />}
              </p>
            </li>
          ))}
        </ul>
      )}
      <section className="px-4 py-5">
        <h2 className="section-title">{fr ? "Portails officiels" : "Official portals"}</h2>
        <ul className="mt-3 space-y-2">
          {OPPORTUNITY_PORTALS.map((p) => (
            <li key={p.u}>
              <a href={p.u} target="_blank" rel="noopener noreferrer" className="tap-row flex items-center gap-3 card p-3.5">
                <I.briefcase className="h-5 w-5 flex-none text-green-deep" />
                <span className="min-w-0 flex-1"><span className="block text-[15px] font-bold">{p.l} ↗</span><span className="block text-[13px] leading-snug text-muted">{p.d}</span></span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
