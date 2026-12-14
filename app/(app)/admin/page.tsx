import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Empty, PageHeader, Tabs } from "@/app/components/shell/shell";
import { communeById, departmentById, regionById } from "@/lib/ci-geo";
import { attachProfiles, fetchAuthors } from "@/lib/data/people";
import { formatDate, t as dict } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Barometer, Official, VerificationRequest } from "@/lib/types";
import { social } from "@/lib/i18n-social";
import { BarometerForm, OfficialForm, VerificationActions } from "./admin-forms";
import { HandoverButton } from "./handover";
import { BlockedTerms } from "./blocked-terms";
import { ReportQueue } from "./report-queue";
import { officialTitle, officialNote } from "@/lib/official-title";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Modération" : "Moderation", robots: { index: false } };
}

const TABS = ["signalements", "verifications", "elus", "mots", "barometres"] as const;
// Badges, office accounts and the directory: the owner and the admins the owner names.
const ADMIN_ONLY: readonly string[] = ["verifications", "elus", "barometres"];
type Tab = (typeof TABS)[number];

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ onglet?: string; type?: string; motif?: string; q?: string }> }) {
  const { onglet, type, motif, q } = await searchParams;
  const viewer = await getViewer();
  // Citizens get a plain 404: the dashboard's existence is not advertised.
  if (!viewer || (!viewer.is_moderator && !viewer.is_admin)) notFound();
  const lang = viewer.lang;
  const t = dict(lang);
  const tab: Tab = TABS.includes(onglet as Tab) ? (onglet as Tab) : "signalements";
  const supabase = await createClient();
  const labels: Record<Tab, string> = { signalements: t.admin.reports, verifications: t.admin.verifications, elus: t.admin.officials, mots: social(lang).filter.tab, barometres: t.admin.barometers };

  return (
    <>
      <PageHeader title={t.admin.title} back="/accueil" />
      {/* The same strip as home: the green bar slides, and the content swipes from one tab to the next. */}
      <Tabs
        label={t.admin.title}
        pager
        className="sub-bar bar border-b border-line"
        items={TABS.filter((k) => viewer.is_admin || !ADMIN_ONLY.includes(k)).map((k) => ({ href: `/admin?onglet=${k}`, label: labels[k], on: tab === k }))}
      />
      {tab === "signalements" && <ReportQueue supabase={supabase} lang={lang} kind={["post", "compte", "message"].includes(type ?? "") ? type : undefined} reason={motif && motif in t.report.reasons ? motif : undefined} />}
      {tab === "verifications" && viewer.is_admin && <Verifications supabase={supabase} lang={lang} />}
      {tab === "elus" && viewer.is_admin && <Officials supabase={supabase} lang={lang} q={q ?? ""} />}
      {tab === "mots" && <Words supabase={supabase} lang={lang} />}
      {tab === "barometres" && viewer.is_admin && <Barometers supabase={supabase} lang={lang} />}
    </>
  );
}

type Client = Awaited<ReturnType<typeof createClient>>;

async function Words({ supabase, lang }: { supabase: Client; lang: "fr" | "en" }) {
  const { data } = await supabase.from("blocked_terms").select("term").order("term").limit(500);
  return <BlockedTerms terms={((data ?? []) as { term: string }[]).map((r) => r.term)} lang={lang} />;
}

async function Verifications({ supabase, lang }: { supabase: Client; lang: "fr" | "en" }) {
  const t = dict(lang);
  const { data } = await supabase.from("verification_requests").select("*").eq("status", "pending").order("created_at", { ascending: true }).limit(50);
  const rows = (data ?? []) as VerificationRequest[];
  if (!rows.length) return <Empty>{t.admin.noVerifications}</Empty>;
  const people = await fetchAuthors(supabase, rows.map((r) => r.user_id));
  const officialIds = rows.map((r) => r.official_id).filter((x): x is string => Boolean(x));
  const { data: offRows } = officialIds.length ? await supabase.from("officials").select("*").in("id", officialIds) : { data: [] };
  const officials = new Map(((offRows ?? []) as Official[]).map((o) => [o.id, o]));
  // Short-lived signed links: documents never get a public URL.
  const sign = async (path: string | null) => (path ? (await supabase.storage.from("politique-documents").createSignedUrl(path, 600)).data?.signedUrl ?? null : null);
  const links = await Promise.all(rows.map(async (r) => ({ id: r.id, doc: await sign(r.document_path), proof: await sign(r.proof_path) })));
  const linkById = new Map(links.map((l) => [l.id, l]));
  return (
    <ul>
      {rows.map((r) => {
        const u = people.get(r.user_id);
        const o = r.official_id ? officials.get(r.official_id) : null;
        const l = linkById.get(r.id);
        return (
          <li key={r.id} className="border-b border-line px-4 py-4">
            <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
              <span className="chip bg-green-soft text-green-deep">{r.requested_type}</span>
              {r.official_id && <span className="chip bg-paper text-ink">{(r as { link_kind?: string }).link_kind === "personal" ? (lang === "fr" ? "Compte personnel" : "Personal account") : (lang === "fr" ? "Compte de fonction" : "Office account")}</span>}
              <span>{formatDate(r.created_at, lang)}</span>
            </p>
            <p className="mt-2 text-[15px] font-semibold">{r.full_name}</p>
            {u && <p className="text-[14px] text-muted"><Link href={`/u/${u.handle}`} className="hover:underline">@{u.handle}</Link> · {u.display_name}</p>}
            {o && <p className="mt-1 text-[14px]"><Link href={`/elus/${o.id}`} className="font-semibold text-green-deep hover:underline">{o.full_name}</Link> · {officialTitle(o.title, lang) || t.officials.mandates[o.mandate]}</p>}
            {r.organisation && <p className="mt-1 text-[14px]">{r.organisation}</p>}
            <p className="mt-2 flex flex-wrap gap-3 text-[14px]">
              <span className="text-muted">{t.admin.documents} :</span>
              {l?.doc ? <a href={l.doc} target="_blank" rel="noreferrer" className="font-semibold text-green-deep hover:underline">{t.settings.document}</a> : <span className="text-muted">—</span>}
              {l?.proof ? <a href={l.proof} target="_blank" rel="noreferrer" className="font-semibold text-green-deep hover:underline">{t.settings.proof}</a> : <span className="text-muted">—</span>}
            </p>
            <div className="mt-3"><VerificationActions id={r.id} lang={lang} /></div>
          </li>
        );
      })}
    </ul>
  );
}

async function Officials({ supabase, lang, q }: { supabase: Client; lang: "fr" | "en"; q: string }) {
  const t = dict(lang);
  const fr = lang === "fr";
  // 783 offices: a search (name, title), and by default the offices someone has claimed, the ones a
  // handover concerns.
  const term = q.trim().replace(/[%,()*]/g, " ").slice(0, 60);
  let query = supabase.from("officials").select("*");
  query = term ? query.or(`full_name.ilike.%${term}%,title.ilike.%${term}%`) : query.not("profile_id", "is", null);
  const { data } = await query.order("updated_at", { ascending: false }).limit(term ? 60 : 100);
  const officials = await attachProfiles(supabase, (data ?? []) as Official[]);
  return (
    <>
      <div className="border-b border-line px-4 py-5">
        <h2 className="font-display text-[18px] font-bold">{t.admin.newOfficial}</h2>
        <div className="mt-4"><OfficialForm lang={lang} /></div>
      </div>
      <form action="/admin" className="flex gap-2 border-b border-line px-4 py-3">
        <input type="hidden" name="onglet" value="elus" />
        <input name="q" defaultValue={q} className="input h-11 flex-1" placeholder={fr ? "Chercher une fonction : Boundiali, ministre…" : "Find an office: Boundiali, minister…"} />
        <button className="btn-primary h-11">{fr ? "Chercher" : "Search"}</button>
      </form>
      <p className="px-4 pt-3 text-[13px] text-muted">
        {term
          ? fr ? `Résultats pour « ${term} »` : `Results for “${term}”`
          : fr ? "Comptes de fonction réclamés. « Passation » archive les publications du mandat sortant et confie le compte au nouveau titulaire." : "Claimed office accounts. “Handover” archives the outgoing term's posts and gives the account to the new holder."}
      </p>
      {officials.length === 0 ? (
        <Empty>{t.admin.empty}</Empty>
      ) : (
        <ul>
          {officials.map((o) => (
            <li key={o.id} className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 text-[14px]">
              <span className="min-w-0">
                <Link href={`/elus/${o.id}`} className="font-semibold hover:underline">{o.full_name}</Link>
                <span className="block truncate text-muted">
                  {officialTitle(o.title, lang) || t.officials.mandates[o.mandate]}
                  {" · "}
                  {communeById.get(o.commune_id ?? 0)?.name ?? departmentById.get(o.department_id ?? 0)?.name ?? regionById.get(o.region_id ?? 0)?.name ?? "Côte d'Ivoire"}
                  {o.party ? ` · ${o.party}` : ""}
                </span>
              </span>
              <span className="flex flex-none flex-col items-end gap-1.5">
                <span className={`chip ${o.profile ? "bg-green-soft text-green-deep" : "bg-paper text-muted"}`}>{o.profile ? `@${o.profile.handle}` : t.myOfficials.unclaimed}</span>
                <HandoverButton officialId={o.id} holder={o.full_name} title={officialTitle(o.title, lang) || t.officials.mandates[o.mandate]} claimed={Boolean(o.profile)} lang={lang} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

async function Barometers({ supabase, lang }: { supabase: Client; lang: "fr" | "en" }) {
  const t = dict(lang);
  const { data } = await supabase.from("barometers").select("*").order("month", { ascending: false }).limit(24);
  const rows = (data ?? []) as Barometer[];
  return (
    <>
      <div className="border-b border-line px-4 py-5">
        <h2 className="font-display text-[18px] font-bold">{t.admin.newBarometer}</h2>
        <div className="mt-4"><BarometerForm lang={lang} /></div>
      </div>
      {rows.length === 0 ? (
        <Empty>{t.admin.empty}</Empty>
      ) : (
        <ul>
          {rows.map((b) => (
            <li key={b.id} className="border-b border-line px-4 py-3 text-[14px]">
              <span className="font-semibold">{b.question}</span>
              <span className="block text-muted">
                {new Date(b.month).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" })} · {b.options.join(" / ")} · {t.admin.closes} {formatDate(b.closes_at, lang)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
