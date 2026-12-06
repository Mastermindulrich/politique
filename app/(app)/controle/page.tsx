import { DebugConsoleToggle } from "@/app/components/shell/debug-console";
import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { formatDate, timeAgo } from "@/lib/i18n";
import { FEATURES, getSettings, type Feature } from "@/lib/settings";
import { createClient, getViewer } from "@/lib/supabase/server";
import { AnnouncementForm, MemberActions, MemberSearch, Switch } from "./controls";
import { CommandCenter } from "./command-center";
import { AppVersions } from "./app-versions";
import { LivesPanel } from "./lives-panel";
import { ReportActions } from "../admin/admin-forms";
import { commandCenterSnapshot } from "@/lib/command-center";
import { fetchAuthors } from "@/lib/data/people";
import { t as dict } from "@/lib/i18n";
import type { Report } from "@/lib/types";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Centre de contrôle" : "Control center", robots: { index: false } };
}

const TABS = ["direct", "apercu", "vitesse", "reglages", "membres", "journal"] as const;
type Tab = (typeof TABS)[number];

const COPY = {
  fr: {
    title: "Centre de contrôle",
    tabs: { direct: "En direct", apercu: "Vue d'ensemble", vitesse: "Vitesse", reglages: "Réglages du site", membres: "Membres et accès", journal: "Journal" },
    moderation: "Modération",
    stats: {
      members: "Membres", members_7d: "Nouveaux (7 jours)", members_24h: "Nouveaux (24 h)", posts: "Publications",
      posts_24h: "Publications (24 h)", messages_24h: "Messages privés (24 h)", open_reports: "Signalements à traiter",
      pending_verifs: "Vérifications en attente", officials: "Mandats dans l'annuaire", suspended: "Comptes suspendus", staff: "Équipe",
    },
    features: {
      signups_open: ["Inscriptions", "Les nouvelles personnes peuvent créer un compte."],
      posting: ["Publications et réponses", "Les membres peuvent publier, répondre et créer des sondages."],
      interactions: ["J'aime, partages, abonnements", "Les membres peuvent aimer, partager, s'abonner et voter aux sondages."],
      messages: ["Messages privés", "Les membres peuvent écrire en privé."],
      interpellations: ["Interpellations", "Les citoyens peuvent interpeller leurs élus et soutenir les interpellations."],
      promises: ["Promesses", "Ajout de promesses et de leurs mises à jour."],
      ideas: ["Boîte à idées", "Propositions des citoyens à leur commune et votes."],
      barometer: ["Baromètre", "Vote au baromètre mensuel."],
      media_uploads: ["Photos et vidéos", "Envoi de photos et de vidéos."],
      verification_requests: ["Demandes de certification", "Les élus, médias et institutions peuvent demander le badge."],
      lives: ["Directs vidéo", "Les membres peuvent passer en direct et inviter des personnes à l'écran."],
    } as Record<Feature, [string, string]>,
    maintenance: ["Mode maintenance", "Le site est fermé à tous sauf à l'équipe. La connexion reste possible."],
    staffNote: "Vous et les administrateurs gardez l'accès à tout, même quand une fonction est coupée.",
    ownerOnly: "Seul le propriétaire peut modifier ces réglages.",
    announcement: "Bandeau d'annonce",
    filters: { all: "Tous", staff: "Équipe", suspended: "Suspendus", verified: "Certifiés" },
    noMembers: "Aucun membre ne correspond.",
    joined: "inscrit",
    lastSeen: "dernière connexion",
    posts: "publications",
    log: { setting: "Réglage modifié", role: "Rôle modifié", badge: "Badge modifié", remove_member: "Membre supprimé", suspend: "Suspension", ban: "Bannissement", unban: "Sanction levée", end_live: "Direct arrêté" },
    noLog: "Aucune action pour l'instant.",
    by: "par",
  },
  en: {
    title: "Control center",
    tabs: { direct: "Live", apercu: "Overview", vitesse: "Speed", reglages: "Site settings", membres: "Members and access", journal: "Log" },
    moderation: "Moderation",
    stats: {
      members: "Members", members_7d: "New (7 days)", members_24h: "New (24 h)", posts: "Posts", posts_24h: "Posts (24 h)",
      messages_24h: "Direct messages (24 h)", open_reports: "Reports to review", pending_verifs: "Pending verifications",
      officials: "Mandates in the directory", suspended: "Suspended accounts", staff: "Staff",
    },
    features: {
      signups_open: ["Sign-ups", "New people can create an account."],
      posting: ["Posts and replies", "Members can post, reply and create polls."],
      interactions: ["Likes, reposts, follows", "Members can like, repost, follow and vote in polls."],
      messages: ["Direct messages", "Members can write privately."],
      interpellations: ["Questions to officials", "Citizens can question their officials and back questions."],
      promises: ["Promises", "Adding promises and their updates."],
      ideas: ["Idea box", "Citizens' proposals to their commune, and votes."],
      barometer: ["Barometer", "Voting in the monthly barometer."],
      media_uploads: ["Photos and videos", "Uploading photos and videos."],
      verification_requests: ["Verification requests", "Officials, media and institutions can request the badge."],
      lives: ["Live video", "Members can go live and invite people on screen."],
    } as Record<Feature, [string, string]>,
    maintenance: ["Maintenance mode", "The site is closed to everyone but staff. Logging in still works."],
    staffNote: "You and the admins keep access to everything, even when a feature is off.",
    ownerOnly: "Only the owner can change these settings.",
    announcement: "Announcement banner",
    filters: { all: "All", staff: "Staff", suspended: "Suspended", verified: "Verified" },
    noMembers: "No member matches.",
    joined: "joined",
    lastSeen: "last login",
    posts: "posts",
    log: { setting: "Setting changed", role: "Role changed", badge: "Badge changed", remove_member: "Member removed", suspend: "Suspension", ban: "Ban", unban: "Sanction lifted", end_live: "Live stopped" },
    noLog: "No actions yet.",
    by: "by",
  },
} as const;

type Member = {
  id: string; handle: string; display_name: string; avatar_url: string | null; account_type: string; verified: boolean;
  is_owner: boolean; is_admin: boolean; is_moderator: boolean; suspended_until: string | null; posts_count: number;
  followers_count: number; created_at: string; email: string | null; last_sign_in_at: string | null;
};

export default async function ControlCenter({ searchParams }: { searchParams: Promise<{ onglet?: string; q?: string; filtre?: string }> }) {
  const sp = await searchParams;
  const viewer = await getViewer();
  // Only the owner and admins; everyone else gets a plain 404.
  if (!viewer || !(viewer.is_owner || viewer.is_admin)) notFound();
  const lang = viewer.lang;
  const c = COPY[lang];
  const owner = Boolean(viewer.is_owner);
  // The live command center is the owner's alone; admins keep the plain overview.
  const tabs = TABS.filter((k) => (owner ? k !== "apercu" : k !== "direct"));
  const tab: Tab = tabs.includes(sp.onglet as Tab) ? (sp.onglet as Tab) : tabs[0];
  const supabase = await createClient();

  return (
    <>
      <PageHeader title={c.title} back="/accueil" />
      <nav className="flex overflow-x-auto border-b border-line" aria-label={c.title}>
        {tabs.map((k) => (
          <Link key={k} href={`/controle?onglet=${k}`} aria-current={tab === k ? "page" : undefined} className={`flex-none px-4 py-3 text-[14px] font-semibold ${tab === k ? "border-b-2 border-green text-ink" : "text-muted"} tap-row`}>
            {c.tabs[k]}
          </Link>
        ))}
        <Link href="/admin" className="flex-none px-4 py-3 text-[14px] font-semibold tap-row text-muted">{c.moderation} →</Link>
      </nav>
      {tab === "direct" && owner && <Live supabase={supabase} lang={lang} ownerId={viewer.id} />}
      {tab === "apercu" && <Overview supabase={supabase} lang={lang} />}
      {tab === "vitesse" && <Speed supabase={supabase} lang={lang} />}
      {tab === "reglages" && <Settings lang={lang} owner={owner} />}
      {tab === "reglages" && <LivesPanel lang={lang} owner={owner} />}
      {tab === "reglages" && <AppVersions supabase={supabase} lang={lang} owner={owner} />}
      {tab === "reglages" && owner && <DebugConsoleToggle lang={lang} />}
      {tab === "membres" && <Members supabase={supabase} lang={lang} owner={owner} viewerId={viewer.id} q={sp.q ?? ""} filter={sp.filtre ?? "all"} />}
      {tab === "journal" && <Log supabase={supabase} lang={lang} />}
    </>
  );
}

type Client = Awaited<ReturnType<typeof createClient>>;

/** Thresholds Google uses for each measure: good up to the first, poor from the second. */
const VITALS: Record<string, { fr: string; en: string; good: number; poor: number; unit: "ms" | "cls" }> = {
  LCP: { fr: "Affichage du contenu principal", en: "Main content shown", good: 2500, poor: 4000, unit: "ms" },
  INP: { fr: "Réaction à un toucher", en: "Response to a tap", good: 200, poor: 500, unit: "ms" },
  CLS: { fr: "Sauts de mise en page", en: "Layout jumps", good: 100, poor: 250, unit: "cls" },
  FCP: { fr: "Premier affichage", en: "First paint", good: 1800, poor: 3000, unit: "ms" },
  TTFB: { fr: "Réponse du serveur", en: "Server response", good: 800, poor: 1800, unit: "ms" },
};

/** Speed as members feel it, from their own phones (web-vitals, 0024_web_vitals.sql). */
async function Speed({ supabase, lang }: { supabase: Client; lang: "fr" | "en" }) {
  const fr = lang === "fr";
  const { data, error } = await supabase.rpc("web_vitals_summary", { days: 7 });
  if (error) {
    return <p className="m-4 rounded-2xl border border-orange/40 bg-orange-soft p-5 text-[14px]">{fr ? "La mesure de vitesse attend la migration 0024." : "Speed tracking is waiting for migration 0024."}</p>;
  }
  const rows = (data ?? []) as { route: string; metric: string; device: string; p75: number; samples: number; good_share: number }[];
  const fmt = (m: string, v: number) => (VITALS[m].unit === "cls" ? (v / 1000).toFixed(2) : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
  const tone = (m: string, v: number) => (v <= VITALS[m].good ? "text-green-deep" : v >= VITALS[m].poor ? "text-orange" : "text-ink");
  // Whole site, every page together, phones first.
  const overall = Object.keys(VITALS).map((m) => {
    const rs = rows.filter((r) => r.metric === m);
    const n = rs.reduce((s, r) => s + Number(r.samples), 0);
    const p = n ? rs.reduce((s, r) => s + r.p75 * Number(r.samples), 0) / n : 0;
    const good = n ? rs.reduce((s, r) => s + r.good_share * Number(r.samples), 0) / n : 0;
    return { m, n, p, good };
  });
  const pages = Array.from(new Set(rows.filter((r) => r.metric === "LCP").sort((a, b) => b.samples - a.samples).map((r) => r.route))).slice(0, 15);
  return (
    <div>
      <p className="px-4 pt-4 text-[14px] text-muted">
        {fr
          ? "Mesuré sur les téléphones des membres (une visite sur quatre), sur 7 jours. Le chiffre est le 75e centile : 3 visites sur 4 font mieux. Vert = bon selon Google, orange = à améliorer."
          : "Measured on members' phones (one visit in four), over 7 days. The figure is the 75th percentile: 3 visits in 4 do better. Green = good by Google's bar, orange = needs work."}
      </p>
      <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
        {overall.map((o) => (
          <div key={o.m} className="card p-3">
            <p className="text-[12px] text-muted">{VITALS[o.m][lang]}</p>
            <p className={`mt-1 font-display text-[24px] font-bold ${o.n ? tone(o.m, o.p) : "text-muted"}`}>{o.n ? fmt(o.m, o.p) : "—"}</p>
            <p className="text-[12px] text-muted">{o.n ? `${Math.round(o.good * 100)} % ${fr ? "bonnes" : "good"} · ${o.n}` : fr ? "pas encore de mesure" : "no data yet"}</p>
          </div>
        ))}
      </div>
      {pages.length > 0 && (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-y border-line text-left text-muted">
              <th className="px-4 py-2 font-semibold">{fr ? "Page" : "Page"}</th>
              <th className="px-2 py-2 font-semibold">LCP</th>
              <th className="px-2 py-2 font-semibold">INP</th>
              <th className="px-4 py-2 font-semibold">CLS</th>
            </tr>
          </thead>
          <tbody>
            {pages.map((route) => (
              <tr key={route} className="border-b border-line">
                <td className="max-w-[40vw] truncate px-4 py-2 font-mono">{route}</td>
                {(["LCP", "INP", "CLS"] as const).map((m, i) => {
                  const rs = rows.filter((r) => r.route === route && r.metric === m);
                  const n = rs.reduce((s, r) => s + Number(r.samples), 0);
                  const p = n ? rs.reduce((s, r) => s + r.p75 * Number(r.samples), 0) / n : 0;
                  return <td key={m} className={`${i === 2 ? "px-4" : "px-2"} py-2 font-semibold ${n ? tone(m, p) : "text-muted"}`}>{n ? fmt(m, p) : "—"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

async function Live({ supabase, lang, ownerId }: { supabase: Client; lang: "fr" | "en"; ownerId: string }) {
  const snap = await commandCenterSnapshot(null);
  if (!snap.ok) {
    return (
      <div className="m-4 rounded-2xl border border-orange/40 bg-orange-soft p-5 text-[14px] leading-relaxed">
        <p className="font-semibold">{lang === "fr" ? "Le centre de commande attend une mise à jour de la base de données." : "The command center is waiting for a database update."}</p>
        <p className="mt-1 text-muted">{lang === "fr" ? "La migration 0018 (compteurs et activité en direct) n'est pas encore appliquée. En attendant, l'ancienne vue reste disponible ci-dessous." : "Migration 0018 (counters and live activity) is not applied yet. Meanwhile the previous overview is below."}</p>
        <div className="-mx-4 mt-3"><Overview supabase={supabase} lang={lang} /></div>
      </div>
    );
  }
  return <CommandCenter initial={snap.dashboard} activity={snap.activity} lang={lang} ownerId={ownerId} queue={<Queue supabase={supabase} lang={lang} />} />;
}

/** The oldest open reports, handled right here; the full queue stays at /admin. */
async function Queue({ supabase, lang }: { supabase: Client; lang: "fr" | "en" }) {
  const t = dict(lang);
  const { data } = await supabase.from("reports").select("*").in("status", ["open", "reviewing"]).is("message_id", null).order("created_at", { ascending: true }).limit(5);
  const reports = (data ?? []) as Report[];
  const postIds = reports.map((r) => r.post_id).filter((x): x is string => Boolean(x));
  const { data: postRows } = postIds.length ? await supabase.from("posts").select("id, text, author_id").in("id", postIds) : { data: [] };
  const posts = new Map(((postRows ?? []) as { id: string; text: string; author_id: string }[]).map((p) => [p.id, p]));
  const people = await fetchAuthors(supabase, [...reports.map((r) => r.profile_id), ...[...posts.values()].map((p) => p.author_id)]);
  return (
    <section className="px-4 pt-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-[17px] font-bold">{lang === "fr" ? "À traiter maintenant" : "To handle now"}</h2>
        <Link href="/admin" className="text-[13px] font-semibold text-green-deep hover:underline">{lang === "fr" ? "Toute la modération" : "All moderation"} →</Link>
      </div>
      {reports.length === 0 ? (
        <p className="mt-3 card p-4 text-[14px] text-muted">{lang === "fr" ? "Aucun signalement en attente." : "No report waiting."}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2.5">
          {reports.map((r) => {
            const post = r.post_id ? posts.get(r.post_id) : null;
            const target = people.get(post?.author_id ?? r.profile_id ?? "");
            return (
              <li key={r.id} className="card p-4">
                <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                  <span className="chip bg-orange-soft text-orange">{t.report.reasons[r.reason as keyof typeof t.report.reasons] ?? r.reason}</span>
                  <span>{timeAgo(r.created_at, lang)}</span>
                  {target && <Link href={`/u/${target.handle}`} className="font-medium text-ink hover:underline">@{target.handle}</Link>}
                </p>
                {post && <p className="mt-2 line-clamp-3 text-[14px]">{post.text}</p>}
                {r.details && <p className="mt-1 text-[13px] text-muted">« {r.details} »</p>}
                <div className="mt-3"><ReportActions reportId={r.id} postId={r.post_id} userId={post?.author_id ?? r.profile_id} lang={lang} /></div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

async function Overview({ supabase, lang }: { supabase: Client; lang: "fr" | "en" }) {
  const c = COPY[lang];
  const { data } = await supabase.rpc("admin_stats");
  const s = (data ?? {}) as Record<keyof typeof c.stats, number>;
  const links: Partial<Record<keyof typeof c.stats, string>> = { open_reports: "/admin?onglet=signalements", pending_verifs: "/admin?onglet=verifications", officials: "/admin?onglet=elus", suspended: "/controle?onglet=membres&filtre=suspended", staff: "/controle?onglet=membres&filtre=staff", members: "/controle?onglet=membres" };
  return (
    <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
      {(Object.keys(c.stats) as (keyof typeof c.stats)[]).map((k) => {
        const body = (
          <>
            <span className="block font-display text-[28px] font-bold leading-none">{Number(s[k] ?? 0).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB")}</span>
            <span className="mt-2 block text-[13px] text-muted">{c.stats[k]}</span>
          </>
        );
        const cls = `rounded-2xl border border-line p-4 ${(k === "open_reports" || k === "pending_verifs") && Number(s[k]) > 0 ? "border-orange/40 bg-orange-soft" : "bg-card"}`;
        const href = links[k];
        return href ? <Link key={k} href={href} className={`${cls} press`}>{body}</Link> : <div key={k} className={cls}>{body}</div>;
      })}
    </div>
  );
}

async function Settings({ lang, owner }: { lang: "fr" | "en"; owner: boolean }) {
  const c = COPY[lang];
  const s = await getSettings();
  return (
    <div className="flex flex-col">
      <p className="border-b border-line px-4 py-3 text-[13px] text-muted">{owner ? c.staffNote : c.ownerOnly}</p>
      <div className="border-b border-line">
        <Switch k="maintenance" on={s.maintenance} title={c.maintenance[0]} body={c.maintenance[1]} danger disabled={!owner} lang={lang} />
      </div>
      <ul>
        {FEATURES.map((f) => (
          <li key={f} className="border-b border-line">
            <Switch k={f} on={s[f]} title={c.features[f][0]} body={c.features[f][1]} disabled={!owner} lang={lang} />
          </li>
        ))}
      </ul>
      <div className="px-4 py-5">
        <h2 className="font-display text-[18px] font-bold">{c.announcement}</h2>
        <div className="mt-3"><AnnouncementForm initial={s.announcement} disabled={!owner} lang={lang} /></div>
      </div>
    </div>
  );
}

async function Members({ supabase, lang, owner, viewerId, q, filter }: { supabase: Client; lang: "fr" | "en"; owner: boolean; viewerId: string; q: string; filter: string }) {
  const c = COPY[lang];
  const f = ["all", "staff", "suspended", "verified"].includes(filter) ? filter : "all";
  const { data } = await supabase.rpc("admin_members", { q: q.slice(0, 80) || null, filter: f, lim: 100, off: 0 });
  const rows = (data ?? []) as Member[];
  return (
    <>
      <div className="flex flex-col gap-3 border-b border-line px-4 py-3">
        <MemberSearch initial={q} filter={f} lang={lang} owner={owner} />
        <div className="flex flex-wrap gap-2">
          {(Object.keys(c.filters) as (keyof typeof c.filters)[]).map((k) => (
            <Link key={k} href={`/controle?onglet=membres&filtre=${k}${q ? `&q=${encodeURIComponent(q)}` : ""}`} aria-current={f === k ? "page" : undefined} className={`chip ${f === k ? "bg-ink text-white" : "bg-paper text-muted hover:text-ink"}`}>
              {c.filters[k]}
            </Link>
          ))}
        </div>
      </div>
      {rows.length === 0 ? (
        <Empty>{c.noMembers}</Empty>
      ) : (
        <ul>
          {rows.map((m) => {
            const suspended = m.suspended_until && new Date(m.suspended_until) > new Date();
            const role = m.is_owner ? "owner" : m.is_admin ? "admin" : m.is_moderator ? "moderator" : "member";
            return (
              <li key={m.id} className="border-b border-line px-4 py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/u/${m.handle}`} className="text-[15px] font-semibold hover:underline">{m.display_name}</Link>
                  <span className="text-[14px] text-muted">@{m.handle}</span>
                  {role !== "member" && <span className="chip bg-green-soft text-green-deep">{roleLabel(role, lang)}</span>}
                  {m.verified && <span className="chip bg-paper text-ink">✓ {m.account_type}</span>}
                  {suspended && <span className="chip bg-orange-soft text-orange">{lang === "fr" ? "Suspendu jusqu'au" : "Suspended until"} {formatDate(m.suspended_until!, lang)}</span>}
                </div>
                <p className="mt-1 text-[13px] text-muted">
                  {m.email && <>{m.email} · </>}
                  {c.joined} {formatDate(m.created_at, lang)} · {m.posts_count} {c.posts}
                  {m.last_sign_in_at && <> · {c.lastSeen} {timeAgo(m.last_sign_in_at, lang)}</>}
                </p>
                {m.id !== viewerId && !m.is_owner && (
                  <div className="mt-3">
                    <MemberActions id={m.id} handle={m.handle} role={role as "admin" | "moderator" | "member"} verified={m.verified} suspended={Boolean(suspended)} owner={owner} lang={lang} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function roleLabel(role: string, lang: "fr" | "en") {
  const fr: Record<string, string> = { owner: "Propriétaire", admin: "Administrateur", moderator: "Modérateur", member: "Membre" };
  const en: Record<string, string> = { owner: "Owner", admin: "Admin", moderator: "Moderator", member: "Member" };
  return (lang === "fr" ? fr : en)[role];
}

type LogRow = { id: number; actor_id: string | null; action: string; target_user_id: string | null; details: Record<string, unknown> | null; created_at: string };
type ModRow = { id: string; moderator_id: string | null; target_user_id: string | null; action: string; reason: string | null; created_at: string };

async function Log({ supabase, lang }: { supabase: Client; lang: "fr" | "en" }) {
  const c = COPY[lang];
  const [{ data: a }, { data: m }] = await Promise.all([
    supabase.from("admin_log").select("*").order("created_at", { ascending: false }).limit(60),
    supabase.from("moderation_actions").select("id, moderator_id, target_user_id, action, reason, created_at").order("created_at", { ascending: false }).limit(60),
  ]);
  const entries = [
    ...((a ?? []) as LogRow[]).map((r) => ({ key: `a${r.id}`, actor: r.actor_id, target: r.target_user_id, action: r.action, detail: describe(r, lang), at: r.created_at })),
    ...((m ?? []) as ModRow[]).map((r) => ({ key: `m${r.id}`, actor: r.moderator_id, target: r.target_user_id, action: r.action, detail: r.reason ?? "", at: r.created_at })),
  ].sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 80);
  if (!entries.length) return <Empty>{c.noLog}</Empty>;
  const ids = [...new Set(entries.flatMap((e) => [e.actor, e.target]).filter((x): x is string => Boolean(x)))];
  const { data: people } = ids.length ? await supabase.from("profiles").select("id, handle").in("id", ids) : { data: [] };
  const handle = new Map(((people ?? []) as { id: string; handle: string }[]).map((p) => [p.id, p.handle]));
  const label = (k: string) => (c.log as Record<string, string>)[k] ?? k.replace(/_/g, " ");
  return (
    <ul>
      {entries.map((e) => (
        <li key={e.key} className="border-b border-line px-4 py-3 text-[14px]">
          <p>
            <span className="font-semibold">{label(e.action)}</span>
            {e.target && handle.get(e.target) && <> · <Link href={`/u/${handle.get(e.target)}`} className="hover:underline">@{handle.get(e.target)}</Link></>}
            {e.detail && <span className="text-muted"> · {e.detail}</span>}
          </p>
          <p className="text-[13px] text-muted">{timeAgo(e.at, lang)}{e.actor && handle.get(e.actor) ? ` · ${c.by} @${handle.get(e.actor)}` : ""}</p>
        </li>
      ))}
    </ul>
  );
}

function describe(r: LogRow, lang: "fr" | "en") {
  const d = r.details ?? {};
  if (r.action === "setting") {
    const key = String(d.key);
    const name = key === "maintenance" ? COPY[lang].maintenance[0] : key === "announcement" ? COPY[lang].announcement : key === "live_limits" ? (lang === "fr" ? "Limites des directs" : "Live limits") : COPY[lang].features[key as Feature]?.[0] ?? key;
    const v = d.value;
    return typeof v === "boolean" ? `${name} : ${v ? (lang === "fr" ? "activé" : "on") : (lang === "fr" ? "coupé" : "off")}` : name;
  }
  if (r.action === "role") return roleLabel(String(d.role), lang);
  if (r.action === "badge") return d.verified ? (lang === "fr" ? "badge accordé" : "badge granted") : (lang === "fr" ? "badge retiré" : "badge removed");
  if (r.action === "remove_member") return `@${String(d.handle ?? "")}`;
  return "";
}
