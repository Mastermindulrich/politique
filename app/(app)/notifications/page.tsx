import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { NotificationList, type Row } from "./list";
import { Avatar } from "@/app/components/ui/avatar";
import { NameBadge } from "@/app/components/ui/badge";
import { I } from "@/app/components/ui/icons";
import { PostIcon } from "@/app/components/post/action-icons";
import { fetchAuthors } from "@/lib/data/people";
import { DOC_LABEL, REPORT_STATUS, type DocType } from "@/lib/everyday";
import { t as dict, formatDate, timeAgo } from "@/lib/i18n";
import { hrefFor } from "@/lib/notify";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Notification } from "@/lib/types";

export const metadata: Metadata = { title: "Notifications" };

// Likes, replies, reposts and quotes show the same glass icons as the buttons under a post.
const POST_ICON: Partial<Record<Notification["type"], (p: { className?: string; on?: boolean }) => React.ReactNode>> = {
  like: PostIcon.like,
  reply: PostIcon.reply,
  repost: PostIcon.repost,
  quote: PostIcon.quote,
};
const ICON: Record<Notification["type"], { icon: keyof typeof I; tone: string }> = {
  like: { icon: "heart", tone: "text-orange" },
  reply: { icon: "reply", tone: "text-green-deep" },
  repost: { icon: "repost", tone: "text-green-deep" },
  quote: { icon: "repost", tone: "text-green-deep" },
  follow: { icon: "user", tone: "text-green-deep" },
  mention: { icon: "reply", tone: "text-green-deep" },
  poll_end: { icon: "poll", tone: "text-muted" },
  interpellation_answer: { icon: "question", tone: "text-green-deep" },
  official_post: { icon: "landmark", tone: "text-green-deep" },
  verification: { icon: "shield", tone: "text-green-deep" },
  moderation: { icon: "flag", tone: "text-orange" },
  message: { icon: "mail", tone: "text-muted" },
  following_post: { icon: "user", tone: "text-green-deep" },
  live: { icon: "video", tone: "text-[#e0245e]" },
  alert: { icon: "alert", tone: "text-orange" },
  reminder: { icon: "clock", tone: "text-orange" },
  report_update: { icon: "check", tone: "text-green-deep" },
};

export default async function NotificationsPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const lang = viewer.lang;
  const t = dict(lang);
  const supabase = await createClient();
  const { data } = await supabase.from("notifications").select("*").eq("user_id", viewer.id).neq("type", "message").order("created_at", { ascending: false }).limit(80);
  const all = (data ?? []) as Notification[];
  const postIds = Array.from(new Set(all.map((r) => r.post_id).filter((x): x is string => Boolean(x))));
  // Only posts that still exist: a deleted or hidden post (moderators and the author can
  // still read those rows) takes its notifications with it.
  const postsRes = postIds.length
    ? await supabase.from("posts").select("id, text").in("id", postIds).is("deleted_at", null).eq("is_hidden", false)
    : { data: [] };
  const posts = new Map(((postsRes.data ?? []) as { id: string; text: string }[]).map((p) => [p.id, p]));
  const rows = all.filter((r) => !r.post_id || posts.has(r.post_id));
  const authors = await fetchAuthors(supabase, rows.map((r) => r.actor_id));
  // Alerts, reminders and report updates point at their own rows: show what they are about.
  const refs = (t: Notification["type"]) => Array.from(new Set(rows.filter((r) => r.type === t && r.ref_id).map((r) => r.ref_id as string)));
  const [alertRes, reminderRes, reportRes] = await Promise.all([
    refs("alert").length ? supabase.from("commune_alerts").select("id, title").in("id", refs("alert")) : Promise.resolve({ data: [] }),
    refs("reminder").length ? supabase.from("document_reminders").select("id, doc_type, label, expires_on").in("id", refs("reminder")) : Promise.resolve({ data: [] }),
    refs("report_update").length ? supabase.from("propositions").select("id, title, status").in("id", refs("report_update")) : Promise.resolve({ data: [] }),
  ]);
  const detail = new Map<string, string>();
  for (const a of (alertRes.data ?? []) as { id: string; title: string }[]) detail.set(a.id, a.title);
  for (const r of (reminderRes.data ?? []) as { id: string; doc_type: DocType; label: string | null; expires_on: string }[]) {
    detail.set(r.id, `${(DOC_LABEL[r.doc_type] ?? DOC_LABEL.autre)[lang]}${r.label ? ` (${r.label})` : ""} · ${lang === "fr" ? "expire le" : "expires on"} ${formatDate(r.expires_on, lang)}`);
  }
  for (const p of (reportRes.data ?? []) as { id: string; title: string; status: keyof typeof REPORT_STATUS }[]) detail.set(p.id, `${p.title} · ${(REPORT_STATUS[p.status] ?? REPORT_STATUS.nouvelle)[lang]}`);
  // Mark everything read now that it has been fetched for display.
  if (all.some((r) => !r.read_at)) await supabase.rpc("mark_notifications_read");

  const href = (n: Notification) => {
    if (n.type === "follow" && n.actor_id) return `/u/${authors.get(n.actor_id)?.handle ?? ""}`;
    if (n.type === "interpellation_answer" && n.ref_id) return `/interpellations/${n.ref_id}`;
    if (n.type === "verification") return "/parametres#verification";
    if (n.type === "alert" || n.type === "reminder" || n.type === "report_update") return hrefFor(n);
    if (n.post_id) return `/p/${n.post_id}`;
    return "/notifications";
  };

  return (
    <>
      <PageHeader title={t.notifications.title} back="/accueil" backLabel={t.common.back} phoneBack>
        <Link href="/parametres#notifications" aria-label={t.notifications.settings} title={t.notifications.settings} className="icon-btn">
          <I.settings className="h-5 w-5" />
        </Link>
      </PageHeader>
      <NotificationList
        lang={lang}
        rows={rows.map((n): Row => {
          const actor = n.actor_id ? authors.get(n.actor_id) : null;
          const meta = ICON[n.type] ?? { icon: "bell" as const, tone: "text-muted" };
          const Icon = I[meta.icon];
          const post = n.post_id ? posts.get(n.post_id) : null;
          return {
            id: n.id,
            href: href(n),
            unread: !n.read_at,
            body: (
              <>
                <span className="flex w-10 flex-none justify-end pt-0.5">
                  {POST_ICON[n.type] ? POST_ICON[n.type]!({ className: `h-7 w-7 ${meta.tone}`, on: true }) : <Icon className={`h-7 w-7 ${meta.tone}`} filled />}
                </span>
                <div className="min-w-0 flex-1">
                  {actor && <Avatar src={actor.avatar_url} name={actor.display_name} size={32} />}
                  <p className="mt-2 text-[15px] leading-snug">
                    {actor && (
                      <span className="inline-flex items-center gap-1 font-bold">
                        {actor.display_name}
                        <NameBadge p={actor} size={16} lang={lang} />
                      </span>
                    )}{" "}
                    {t.notifications[n.type]}
                    <span className="whitespace-nowrap text-muted"> · {timeAgo(n.created_at, lang)}</span>
                  </p>
                  {post && <p className="mt-1 line-clamp-2 text-[15px] leading-snug text-muted">{post.text}</p>}
                  {n.ref_id && detail.has(n.ref_id) && <p className="mt-1 line-clamp-2 text-[15px] leading-snug text-muted">{detail.get(n.ref_id)}</p>}
                </div>
              </>
            ),
          };
        })}
      />
    </>
  );
}
