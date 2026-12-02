import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { PropositionStatus, PropositionVote } from "@/app/components/civic";
import { ReportIdeaForm } from "@/app/components/everyday-forms";
import { StatusChip } from "@/app/components/official-card";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { communeById, communes } from "@/lib/ci-geo";
import { fetchAuthors } from "@/lib/data/people";
import { REPORT_LABEL, REPORT_STATUS, type ReportCategory } from "@/lib/everyday";
import { t as dict, timeAgo } from "@/lib/i18n";
import { createClient, getViewer, getViewerPrivate } from "@/lib/supabase/server";
import type { Proposition } from "@/lib/types";

export const metadata: Metadata = { title: "Signalements et idées" };

type Tab = "tout" | "signalement" | "idee";

/**
 * One box per commune for both what is broken (a report: category, place, photo) and what
 * could be better (an idea). Neighbours support either; the town hall and the officials
 * update the status, and the author is notified.
 */
export default async function IdeasPage({ searchParams }: { searchParams: Promise<{ commune?: string; type?: string; nouveau?: string }> }) {
  const sp = await searchParams;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const t = dict(lang);
  const supabase = await createClient();
  const priv = viewer && !sp.commune ? await getViewerPrivate() : null;
  const communeId = sp.commune && communeById.has(Number(sp.commune)) ? Number(sp.commune) : priv?.vote_commune_id ?? viewer?.shown_commune_id ?? null;
  const name = communeId ? communeById.get(communeId)?.name : null;
  const tab: Tab = sp.type === "signalement" || sp.type === "idee" ? sp.type : "tout";

  let rows: Proposition[] = [];
  let voted = new Set<string>();
  let canManage = Boolean(viewer?.is_moderator || viewer?.is_admin);
  if (communeId) {
    let q = supabase.from("propositions").select("*").eq("commune_id", communeId);
    if (tab !== "tout") q = q.eq("kind", tab);
    const { data } = await q.order("votes_count", { ascending: false }).order("created_at", { ascending: false }).limit(60);
    rows = (data ?? []) as Proposition[];
    if (viewer) {
      const [v, o] = await Promise.all([
        rows.length ? supabase.from("proposition_votes").select("proposition_id").eq("user_id", viewer.id).in("proposition_id", rows.map((r) => r.id)) : Promise.resolve({ data: [] }),
        supabase.from("officials").select("id").eq("profile_id", viewer.id).eq("commune_id", communeId).limit(1),
      ]);
      voted = new Set(((v.data ?? []) as { proposition_id: string }[]).map((x) => x.proposition_id));
      if ((o.data ?? []).length) canManage = true;
    }
  }
  const authors = await fetchAuthors(supabase, rows.map((r) => r.author_id));
  const href = (k: Tab) => `/idees?${communeId ? `commune=${communeId}&` : ""}${k === "tout" ? "" : `type=${k}`}`.replace(/[?&]$/, "");
  const TABS: { k: Tab; l: string }[] = [
    { k: "tout", l: fr ? "Tout" : "All" },
    { k: "signalement", l: fr ? "Problèmes" : "Problems" },
    { k: "idee", l: fr ? "Idées" : "Ideas" },
  ];

  return (
    <>
      <PageHeader title={fr ? "Signalements et idées" : "Reports and ideas"} subtitle={name ?? undefined} back={viewer ? "/ma-commune" : "/explorer"} />
      <div className="border-b border-line px-4 py-3.5">
        <p className="text-[14px] leading-relaxed text-muted">
          {fr ? "Un nid-de-poule, un lampadaire éteint, des ordures, ou une idée pour améliorer la commune. Les voisins soutiennent, la mairie et les élus répondent, et vous êtes prévenu quand le statut change." : "A pothole, a broken street light, rubbish, or an idea to improve the commune. Neighbours support, the town hall and officials respond, and you are told when the status changes."}
        </p>
        <form action="/idees" className="mt-3 flex gap-2">
          {tab !== "tout" && <input type="hidden" name="type" value={tab} />}
          <label className="flex-1">
            <span className="sr-only">{t.ideas.commune}</span>
            <select name="commune" className="select h-11" defaultValue={communeId ?? ""}>
              <option value="" disabled>{t.explore.chooseCity}</option>
              {[...communes].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <button type="submit" className="btn-ghost h-11">OK</button>
        </form>
      </div>
      <div className="border-b border-line px-4 py-3">
        <ReportIdeaForm communeId={communeId} lang={lang} signedIn={Boolean(viewer)} initialKind={tab === "idee" ? "idee" : "signalement"} open={sp.nouveau === "1"} />
      </div>
      <nav className="flex border-b border-line" aria-label={fr ? "Filtrer" : "Filter"}>
        {TABS.map((x) => (
          <Link key={x.k} href={href(x.k)} aria-current={tab === x.k ? "page" : undefined} className={`flex-1 py-3 text-center text-[14px] font-semibold ${tab === x.k ? "border-b-2 border-green text-ink" : "text-muted"}`}>{x.l}</Link>
        ))}
      </nav>
      {!communeId ? (
        <Empty>{fr ? "Choisissez une commune pour voir ses signalements et ses idées." : "Choose a commune to see its reports and ideas."}</Empty>
      ) : rows.length === 0 ? (
        <Empty>{tab === "signalement" ? (fr ? "Aucun problème signalé pour l'instant." : "No problem reported yet.") : t.ideas.empty}</Empty>
      ) : (
        <ul>
          {rows.map((r) => {
            const a = authors.get(r.author_id);
            const report = r.kind === "signalement";
            const cat = report ? REPORT_LABEL[(r.category as ReportCategory) ?? "autre"] ?? REPORT_LABEL.autre : null;
            const statusLabel = report ? REPORT_STATUS[r.status][lang] : t.ideas.status[r.status];
            return (
              <li key={r.id} className="flex gap-3 border-b border-line px-4 py-4">
                <PropositionVote id={r.id} initial={voted.has(r.id)} count={r.votes_count} lang={lang} signedIn={Boolean(viewer)} />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">
                    {cat ? <>{cat.emoji} {cat[lang]}</> : <>💡 {fr ? "Idée" : "Idea"}</>}
                    {r.place && <span className="normal-case tracking-normal"> · {r.place}</span>}
                  </p>
                  <h2 className="mt-0.5 text-[16px] font-semibold leading-snug">{r.title}</h2>
                  <p className="mt-1 whitespace-pre-wrap text-[14px] text-muted">{r.body}</p>
                  {r.photo_url && (
                    <a href={r.photo_url} target="_blank" rel="noopener noreferrer" className="mt-2 block w-fit">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.photo_url} alt={fr ? "Photo du signalement" : "Report photo"} loading="lazy" className="max-h-56 rounded-xl border border-line object-cover" />
                    </a>
                  )}
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                    {canManage ? <PropositionStatus id={r.id} status={r.status} lang={lang} /> : <StatusChip status={r.status} label={statusLabel} />}
                    {a && <Link href={`/u/${a.handle}`} className="hover:underline">@{a.handle}</Link>}
                    <span>· {timeAgo(r.created_at, lang)}</span>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
