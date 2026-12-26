import Link from "next/link";
import { Empty } from "@/app/components/shell/shell";
import { fetchAuthors } from "@/lib/data/people";
import { t as dict, timeAgo } from "@/lib/i18n";
import type { createClient } from "@/lib/supabase/server";
import type { Post, Report } from "@/lib/types";
import { QueueActions } from "./admin-forms";

type Client = Awaited<ReturnType<typeof createClient>>;
type Lang = "fr" | "en";
type Kind = "post" | "compte" | "message";

/** How serious each reason is, to put the worst first (as Ozone's priority queue). */
const WEIGHT: Record<string, number> = { violence: 4, moins_de_16: 4, haine: 3, harcelement: 3, contenu_adulte: 2, usurpation: 2, desinformation: 2, spam: 1, autre: 1 };

type Group = {
  key: string;
  kind: Kind;
  subject: string;
  reports: (Report & { reviewed_by?: string | null })[];
  reasons: Map<string, number>;
  first: string;
  last: string;
  priority: number;
  reviewer: string | null;
};

/**
 * The reports queue, after Bluesky's Ozone (MIT): reports are grouped by what they are about, so
 * ten reports on one post are one card settled in one go; the worst come first (reason × number of
 * reporters); a moderator can say "Je m'en occupe" so nobody else acts on it at the same time; and
 * each card shows the account's history (age, past moderation) before you decide.
 */
export async function ReportQueue({ supabase, lang, kind, reason }: { supabase: Client; lang: Lang; kind?: string; reason?: string }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const { data } = await supabase.from("reports").select("*").in("status", ["open", "reviewing"]).order("created_at", { ascending: true }).limit(500);
  const all = (data ?? []) as (Report & { reviewed_by?: string | null })[];

  const groups = new Map<string, Group>();
  for (const r of all) {
    const [k, subject]: [Kind, string] = r.post_id ? ["post", r.post_id] : r.profile_id ? ["compte", r.profile_id] : ["message", r.message_id ?? r.id];
    const key = `${k}:${subject}`;
    const g: Group = groups.get(key) ?? { key, kind: k, subject, reports: [], reasons: new Map(), first: r.created_at, last: r.created_at, priority: 0, reviewer: null };
    g.reports.push(r);
    g.reasons.set(r.reason, (g.reasons.get(r.reason) ?? 0) + 1);
    if (r.created_at < g.first) g.first = r.created_at;
    if (r.created_at > g.last) g.last = r.created_at;
    if (r.status === "reviewing" && r.reviewed_by) g.reviewer = r.reviewed_by;
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    // Distinct reporters count, not reports: one person reporting five times is one voice.
    const reporters = new Set(g.reports.map((r) => r.reporter_id)).size;
    const worst = Math.max(...[...g.reasons.keys()].map((x) => WEIGHT[x] ?? 1));
    g.priority = worst * (1 + Math.log2(reporters));
  }
  const counts = { post: 0, compte: 0, message: 0 } as Record<Kind, number>;
  for (const g of groups.values()) counts[g.kind]++;
  const list = [...groups.values()]
    .filter((g) => !kind || g.kind === kind)
    .filter((g) => !reason || g.reasons.has(reason))
    .sort((a, b) => b.priority - a.priority || a.first.localeCompare(b.first))
    .slice(0, 60);

  const postIds = list.filter((g) => g.kind === "post").map((g) => g.subject);
  const { data: postRows } = postIds.length ? await supabase.from("posts").select("id, text, author_id, is_hidden, created_at").in("id", postIds) : { data: [] };
  const posts = new Map(((postRows ?? []) as Pick<Post, "id" | "text" | "author_id" | "is_hidden" | "created_at">[]).map((p) => [p.id, p]));
  const targetOf = (g: Group) => (g.kind === "post" ? posts.get(g.subject)?.author_id : g.kind === "compte" ? g.subject : undefined);
  const targets = list.map(targetOf).filter((x): x is string => Boolean(x));
  const [people, historyRes, agesRes] = await Promise.all([
    fetchAuthors(supabase, [...targets, ...list.flatMap((g) => g.reports.map((r) => r.reporter_id)), ...list.map((g) => g.reviewer).filter((x): x is string => Boolean(x))]),
    targets.length ? supabase.from("moderation_actions").select("target_user_id, action").in("target_user_id", targets) : Promise.resolve({ data: [] }),
    targets.length ? supabase.from("profiles").select("id, created_at, suspended_until").in("id", targets) : Promise.resolve({ data: [] }),
  ]);
  const history = new Map<string, { hidden: number; suspended: number }>();
  for (const h of (historyRes.data ?? []) as { target_user_id: string; action: string }[]) {
    const x = history.get(h.target_user_id) ?? { hidden: 0, suspended: 0 };
    if (h.action === "hide_post" || h.action === "delete_post") x.hidden++;
    if (h.action === "suspend" || h.action === "ban") x.suspended++;
    history.set(h.target_user_id, x);
  }
  const ages = new Map(((agesRes.data ?? []) as { id: string; created_at: string; suspended_until: string | null }[]).map((p) => [p.id, p]));

  const kinds: [Kind | "", string][] = [["", fr ? "Tout" : "All"], ["post", fr ? "Publications" : "Posts"], ["compte", fr ? "Comptes" : "Accounts"], ["message", fr ? "Messages" : "Messages"]];
  const href = (k: string, r?: string) => `/admin?onglet=signalements${k ? `&type=${k}` : ""}${r ? `&motif=${r}` : ""}`;

  return (
    <>
      <div className="flex gap-2 overflow-x-auto border-b border-line px-4 py-2.5">
        {kinds.map(([k, label]) => (
          <Link key={k || "all"} href={href(k, reason)} className={`pill flex-none ${(kind ?? "") === k ? "pill-on" : ""}`}>
            {label}
            {k && counts[k as Kind] > 0 && <span className="ml-1 opacity-70">{counts[k as Kind]}</span>}
          </Link>
        ))}
      </div>
      <div className="flex gap-2 overflow-x-auto border-b border-line px-4 py-2.5">
        {Object.keys(t.report.reasons).map((r) => (
          <Link key={r} href={href(kind ?? "", reason === r ? undefined : r)} className={`pill flex-none !py-1 text-[13px] ${reason === r ? "pill-on" : ""}`}>
            {t.report.reasons[r as keyof typeof t.report.reasons]}
          </Link>
        ))}
      </div>
      {!list.length ? (
        <Empty>{t.admin.noReports}</Empty>
      ) : (
        <ul>
          {list.map((g) => {
            const post = g.kind === "post" ? posts.get(g.subject) : null;
            const targetId = targetOf(g);
            const target = targetId ? people.get(targetId) : undefined;
            const h = targetId ? history.get(targetId) : undefined;
            const prof = targetId ? ages.get(targetId) : undefined;
            const reviewer = g.reviewer ? people.get(g.reviewer) : undefined;
            const reporters = new Set(g.reports.map((r) => r.reporter_id)).size;
            const details = g.reports.filter((r) => r.details).slice(-3);
            const days = prof ? Math.max(0, Math.floor((Date.now() - new Date(prof.created_at).getTime()) / 86400_000)) : null;
            return (
              <li key={g.key} className="border-b border-line px-4 py-4">
                <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold">
                  {[...g.reasons.entries()]
                    .sort((a, b) => (WEIGHT[b[0]] ?? 1) - (WEIGHT[a[0]] ?? 1))
                    .map(([r, n]) => (
                      <span key={r} className="chip bg-orange-soft text-orange">
                        {t.report.reasons[r as keyof typeof t.report.reasons] ?? r}
                        {n > 1 && ` ×${n}`}
                      </span>
                    ))}
                  <span className="font-normal text-muted">
                    {reporters} {fr ? `personne${reporters > 1 ? "s" : ""}` : `reporter${reporters > 1 ? "s" : ""}`} · {timeAgo(g.last, lang)}
                  </span>
                </div>
                {reviewer && (
                  <p className="mt-1.5 text-[12px] font-semibold text-green-deep">
                    {fr ? "Pris en charge par" : "Taken by"} @{reviewer.handle}
                  </p>
                )}
                {target && (
                  <p className="mt-2 text-[14px]">
                    <Link href={`/u/${target.handle}`} className="font-semibold hover:underline">{target.display_name}</Link> <span className="text-muted">@{target.handle}</span>
                  </p>
                )}
                {targetId && (
                  <p className="mt-0.5 text-[12px] text-muted">
                    {days !== null && (fr ? `Compte créé il y a ${days} j` : `Account ${days} days old`)}
                    {h && h.hidden > 0 && ` · ${h.hidden} ${fr ? `publication${h.hidden > 1 ? "s" : ""} masquée${h.hidden > 1 ? "s" : ""}` : `hidden post${h.hidden > 1 ? "s" : ""}`}`}
                    {h && h.suspended > 0 && ` · ${h.suspended} ${fr ? `suspension${h.suspended > 1 ? "s" : ""}` : `suspension${h.suspended > 1 ? "s" : ""}`}`}
                    {prof?.suspended_until && new Date(prof.suspended_until) > new Date() && <span className="font-semibold text-orange"> · {fr ? "suspendu en ce moment" : "suspended now"}</span>}
                    {!h && days !== null && (fr ? " · aucun antécédent" : " · no history")}
                  </p>
                )}
                {post && (
                  <Link href={`/p/${post.id}`} className="mt-2 block rounded-2xl border border-line bg-paper px-3 py-2 text-[14px] hover:bg-card">
                    <span className="line-clamp-4 whitespace-pre-wrap">{post.text || "…"}</span>
                    {post.is_hidden && <span className="mt-1 block text-[12px] font-semibold text-orange">{fr ? "Déjà masqué" : "Already hidden"}</span>}
                  </Link>
                )}
                {g.kind === "message" && <p className="mt-2 text-[13px] text-muted">{fr ? "Message privé signalé (son contenu n'est pas affiché ici)" : "Reported direct message (content not shown here)"}</p>}
                {details.map((r) => {
                  const who = people.get(r.reporter_id);
                  return (
                    <p key={r.id} className="mt-2 whitespace-pre-wrap text-[13px] text-muted">
                      « {r.details} »{who && <span> · @{who.handle}</span>}
                    </p>
                  );
                })}
                <div className="mt-3">
                  <QueueActions reportIds={g.reports.map((r) => r.id)} postId={post?.id ?? null} userId={targetId ?? null} taken={Boolean(g.reviewer)} lang={lang} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
