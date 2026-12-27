import Form from "next/form";
import Link from "next/link";
// The commune picker is shared with the daily-service pages, where it lives.
import { CommunePicker } from "@/app/(app)/ma-commune/commune-picker";
// The pill row is shared with the other browse pages, where it lives.
import { Pills } from "@/app/(app)/explorer/pills";
import { canPublishService } from "@/app/components/everyday";
import { SaveJob } from "@/app/components/jobs";
import { I } from "@/app/components/ui/icons";
import { communeById } from "@/lib/ci-geo";
import { dateText } from "@/lib/dates";
import { openOpportunitiesCounted } from "@/lib/data/everyday";
import { CONTRACT_EN, OPPORTUNITY_KINDS, OPPORTUNITY_LABEL, OPPORTUNITY_PORTALS, daysLeft, postedAgo, type Opportunity, type OpportunityKind } from "@/lib/everyday";
import { createClient, getViewerPrivate } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";


type Lang = "fr" | "en";
const PAGE = 20;

/** Where an offer is, in a few words: one town, "Abidjan", "Bouaké, Korhogo +2", or the whole country. */
export function jobPlace(o: Pick<Opportunity, "commune_id" | "areas" | "place">, fr: boolean) {
  if (o.commune_id) return communeById.get(o.commune_id)?.name ?? o.place ?? "";
  if (o.areas?.length) {
    const first = (o.place ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    if (first.length <= 2) return first.join(", ");
    return `${first.slice(0, 2).join(", ")} +${first.length - 2}`;
  }
  return o.place && /international/i.test(o.place) ? o.place : fr ? "Tout le pays" : "Whole country";
}

/** "Plus que 3 jours", in orange when it is close. */
export function DeadlineChip({ deadline, lang }: { deadline: string | null; lang: Lang }) {
  const left = daysLeft(deadline);
  if (left === null || left < 0) return null;
  const fr = lang === "fr";
  const label = left === 0 ? (fr ? "Dernier jour" : "Last day") : left === 1 ? (fr ? "Jusqu'à demain" : "Until tomorrow") : left <= 14 ? (fr ? `Encore ${left} jours` : `${left} days left`)
    : `${fr ? "Jusqu'au" : "Until"} ${dateText(`${deadline}T12:00:00Z`, fr ? "fr" : "en", { day: "numeric", month: "short", timeZone: "UTC" })}`;
  return <span className={`chip ${left <= 7 ? "bg-orange-soft text-orange" : "bg-line/50 text-muted"}`}><I.clock className="h-3 w-3" />{label}</span>;
}

/** One offer in a list: what, who, where, and the two facts people decide on. The whole row opens it. */
export function JobCard({ o, lang, saved, signedIn }: { o: Opportunity; lang: Lang; saved: boolean; signedIn: boolean }) {
  const fr = lang === "fr";
  return (
    <li className="relative">
      <Link href={`/demarches/emplois/${o.id}`} className="tap-row block px-4 py-3.5 pr-14">
        <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-orange">
          {OPPORTUNITY_LABEL[o.kind][lang]}
          <span className="normal-case tracking-normal text-muted"> · {jobPlace(o, fr)}</span>
        </p>
        <h3 className="mt-0.5 text-[16px] font-bold leading-snug">{o.title}</h3>
        <p className="truncate text-[14px] font-semibold text-muted">{o.organisation}</p>
        <p className="mt-2 flex flex-wrap items-center gap-1.5">
          {o.in_app_apply && <span className="chip bg-green-soft text-green-deep"><I.check className="h-3 w-3" />{fr ? "Postulez ici" : "Apply here"}</span>}
          {o.contract && <span className="chip bg-line/50 text-ink">{o.contract.split(/\s*(?:,|&)\s*/).slice(0, 2).map((c) => (fr ? c : CONTRACT_EN[c] ?? c)).join(" · ")}</span>}
          {o.salary && <span className="chip bg-line/50 text-ink">{o.salary}</span>}
          <DeadlineChip deadline={o.deadline} lang={lang} />
          <span className="text-[12.5px] text-muted">{postedAgo(o, lang)}{o.source_label ? ` · ${o.source_label}` : ""}</span>
        </p>
      </Link>
      <span className="absolute right-2.5 top-2.5"><SaveJob id={o.id} saved={saved} signedIn={signedIn} lang={lang} /></span>
    </li>
  );
}

/**
 * The jobs board: search, commune, kind, then the offers. Shown on /demarches/emplois and as the last
 * panel of the home screen (`fil` keeps that tab on every link). On home the kinds do not swipe: the
 * feeds' strip already answers the finger.
 */
export async function JobsBrowser({ viewer, lang, path, fil, sp }: { viewer: Profile | null; lang: Lang; path: string; fil?: string; sp: { commune?: string; type?: string; q?: string; quand?: string; p?: string } }) {
  const fr = lang === "fr";
  const home = Boolean(fil);
  const priv = viewer ? await getViewerPrivate() : null;
  const asked = sp.commune === "" ? null : sp.commune && communeById.has(Number(sp.commune)) ? Number(sp.commune) : undefined;
  // Home opens on the whole country (the widest, never empty); the page opens on the member's commune.
  const cid = asked === undefined ? (home ? null : priv?.vote_commune_id ?? null) : asked;
  const kind = OPPORTUNITY_KINDS.includes(sp.type as OpportunityKind) ? (sp.type as OpportunityKind) : null;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const week = sp.quand === "semaine";
  const pages = Math.min(Math.max(Number(sp.p) || 1, 1), 10);
  const filters = { communeId: cid, kind, q, when: week ? ("week" as const) : null };
  const supabase = await createClient();
  const [{ rows, total }, savedRes] = await Promise.all([
    openOpportunitiesCounted(supabase, { ...filters, limit: PAGE * pages }),
    viewer ? supabase.from("opportunity_saves").select("opportunity_id").eq("user_id", viewer.id).limit(500) : Promise.resolve({ data: [] as { opportunity_id: string }[] }),
  ]);
  const saved = new Set((savedRes.data ?? []).map((r: { opportunity_id: string }) => r.opportunity_id));
  const href = (over: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const all: Record<string, string | null> = { fil: fil ?? null, commune: asked === undefined ? null : cid ? String(cid) : "", type: kind, q: q || null, quand: week ? "semaine" : null, ...over };
    for (const [k, v] of Object.entries(all)) if (v !== null) p.set(k, v);
    const s = p.toString();
    return s ? `${path}?${s}` : path;
  };
  const communeName = cid ? communeById.get(cid)?.name : null;
  const filtered = Boolean(kind || q || week || cid);

  return (
    <>
      <div data-tour="jobs" className="space-y-2.5 border-b border-line px-4 py-3.5">
        {/* One line: what, then where. Both answer without reloading the document. */}
        <Form action={path} role="search" className="flex gap-2">
          {fil && <input type="hidden" name="fil" value={fil} />}
          {asked !== undefined && <input type="hidden" name="commune" value={cid ?? ""} />}
          {kind && <input type="hidden" name="type" value={kind} />}
          <label className="relative block min-w-0 flex-1">
            <span className="sr-only">{fr ? "Rechercher une offre" : "Search offers"}</span>
            <I.search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" />
            <input name="q" type="search" defaultValue={q} className="input h-11 pl-10" placeholder={fr ? "Métier, employeur, mot-clé" : "Job, employer, keyword"} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="search" />
          </label>
        </Form>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1"><CommunePickerWith action={path} fil={fil} kind={kind} q={q} communeId={cid} lang={lang} /></div>
          <Link href={href({ quand: week ? null : "semaine", p: null })} aria-pressed={week} className={week ? "pill-on" : "pill"}>{fr ? "Cette semaine" : "This week"}</Link>
        </div>
      </div>
      <Pills
        label={fr ? "Type d'offre" : "Offer type"}
        swipe={!home}
        className="border-b border-line px-4 py-3"
        items={[
          { href: href({ type: null, p: null }), label: fr ? "Tout" : "All", on: !kind },
          ...OPPORTUNITY_KINDS.map((k) => ({ href: href({ type: k, p: null }), label: OPPORTUNITY_LABEL[k][lang], on: kind === k })),
        ]}
      />
      <div className="flex items-center justify-between gap-3 px-4 pb-1 pt-3">
        <p className="text-[13px] text-muted" aria-live="polite">
          <strong className="font-bold text-ink">{total.toLocaleString(fr ? "fr-FR" : "en-GB")}</strong>{" "}
          {fr ? `offre${total > 1 ? "s" : ""} ouverte${total > 1 ? "s" : ""}` : `open offer${total === 1 ? "" : "s"}`}
          {communeName ? ` · ${communeName}` : ""}
        </p>
        {viewer && <Link href="/demarches/emplois/mon-espace" className="flex items-center gap-1 text-[13px] font-semibold text-green-deep"><I.bookmark className="h-4 w-4" />{fr ? "Mon espace" : "My space"}</Link>}
      </div>

      {rows.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <p className="text-[14.5px] leading-relaxed text-muted">
            {filtered ? (fr ? "Aucune offre ouverte ne correspond pour l'instant." : "No open offer matches for now.") : (fr ? "Aucune offre ouverte pour l'instant." : "No open offer yet.")}
          </p>
          {filtered && <Link href={fil ? `${path}?fil=${fil}&commune=` : `${path}?commune=`} className="btn-soft btn-sm mt-3">{fr ? "Voir toutes les offres du pays" : "See every offer in the country"}</Link>}
        </div>
      ) : (
        <ul className="divide-y divide-line border-b border-line">
          {rows.map((o) => <JobCard key={o.id} o={o} lang={lang} saved={saved.has(o.id)} signedIn={Boolean(viewer)} />)}
        </ul>
      )}
      {rows.length < total && pages < 10 && (
        <div className="px-4 py-4 text-center">
          <Link href={href({ p: String(pages + 1) })} scroll={false} className="btn-ghost">{fr ? "Voir plus d'offres" : "See more offers"}</Link>
        </div>
      )}

      <section className="space-y-3 px-4 py-5">
        <div className="card flex items-start gap-3 p-4">
          <I.shield className="mt-0.5 h-5 w-5 flex-none text-green-deep" />
          <p className="text-[13.5px] leading-relaxed text-muted">
            {fr
              ? "Chaque offre indique sa source. Ne payez jamais pour postuler : ni frais de dossier, ni formation, ni caution. Signalez l'offre qui vous le demande, nous la retirons."
              : "Every offer shows its source. Never pay to apply: no fees, no training, no deposit. Report any offer that asks, we remove it."}
          </p>
        </div>
        <Link href="/demarches/emplois/publier" className="tap-row card flex items-center gap-3 p-4">
          <I.plus className="h-5 w-5 flex-none text-green-deep" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-bold">{fr ? "Vous recrutez ? Publiez une offre" : "Hiring? Post an offer"}</span>
            <span className="block text-[13px] leading-snug text-muted">{canPublishService(viewer) ? (fr ? "Recevez les candidatures ici, avec CV." : "Receive applications here, with CVs.") : (fr ? "Réservé aux comptes vérifiés, pour protéger les candidats." : "For verified accounts, to protect applicants.")}</span>
          </span>
        </Link>
        <details className="card p-4">
          <summary className="cursor-pointer text-[15px] font-bold">{fr ? "Portails officiels des concours" : "Official exam portals"}</summary>
          <ul className="mt-3 space-y-3">
            {OPPORTUNITY_PORTALS.map((p) => (
              <li key={p.u}>
                <a href={p.u} target="_blank" rel="noopener noreferrer" className="block">
                  <span className="block text-[14.5px] font-semibold text-green-deep">{fr ? p.l : p.en[0]} ↗</span>
                  <span className="block text-[13px] leading-snug text-muted">{fr ? p.d : p.en[1]}</span>
                </a>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </>
  );
}

/** The commune picker, keeping the tab, the kind and the words typed. */
function CommunePickerWith({ action, fil, kind, q, communeId, lang }: { action: string; fil?: string; kind: string | null; q: string; communeId: number | null; lang: Lang }) {
  const keep: Record<string, string> = {};
  if (fil) keep.fil = fil;
  if (kind) keep.type = kind;
  if (q) keep.q = q;
  return <CommunePicker action={action} communeId={communeId} lang={lang} allLabel={lang === "fr" ? "Tout le pays" : "Whole country"} keep={keep} />;
}
