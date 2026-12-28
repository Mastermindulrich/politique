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
import { t as dict, timeAgo } from "@/lib/i18n";
import { hrefFor } from "@/lib/notify";
import { loadDetails } from "@/lib/notify-detail";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Notification } from "@/lib/types";
import { must } from "@/lib/must-read";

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
  pharmacy: { icon: "cross", tone: "text-green-deep" },
  price: { icon: "fuel", tone: "text-orange" },
  opportunity: { icon: "briefcase", tone: "text-green-deep" },
  job_application: { icon: "briefcase", tone: "text-orange" },
  application_update: { icon: "briefcase", tone: "text-green-deep" },
  interpellation_new: { icon: "question", tone: "text-orange" },
  proposition_new: { icon: "bulb", tone: "text-green-deep" },
  permanence: { icon: "calendar", tone: "text-green-deep" },
  context_note: { icon: "flag", tone: "text-orange" },
  message_reaction: { icon: "smile", tone: "text-muted" },
  office_team: { icon: "people", tone: "text-green-deep" },
  follow_request: { icon: "user", tone: "text-orange" },
  follow_accepted: { icon: "user", tone: "text-green-deep" },
};

export default async function NotificationsPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const lang = viewer.lang;
  const t = dict(lang);
  const supabase = await createClient();
  const { data } = must(await supabase.from("notifications").select("*").eq("user_id", viewer.id).not("type", "in", "(message,message_reaction)").order("created_at", { ascending: false }).limit(80), "notifications");
  const all = (data ?? []) as Notification[];
  const postIds = Array.from(new Set(all.map((r) => r.post_id).filter((x): x is string => Boolean(x))));
  // Only posts that still exist: a deleted or hidden post (moderators and the author can
  // still read those rows) takes its notifications with it.
  const postsRes = postIds.length
    ? must(await supabase.from("posts").select("id, text").in("id", postIds).is("deleted_at", null).eq("is_hidden", false), "posts of notifications") // else they would be hidden, then marked read
    : { data: [] };
  const posts = new Map(((postsRes.data ?? []) as { id: string; text: string }[]).map((p) => [p.id, p]));
  const rows = all.filter((r) => !r.post_id || posts.has(r.post_id));
  const authors = await fetchAuthors(supabase, rows.map((r) => r.actor_id));
  // Service notifications point at their own rows: show what they are about, and open the right place.
  const details = await loadDetails(supabase, rows);
  // Mark everything read now that it has been fetched for display.
  if (all.some((r) => !r.read_at)) await supabase.rpc("mark_notifications_read");

  const href = (n: Notification) =>
    hrefFor({ ...n, actorHandle: n.actor_id ? authors.get(n.actor_id)?.handle ?? null : null, refHref: n.ref_id ? details.get(n.ref_id)?.href : null });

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
          const d = n.ref_id ? details.get(n.ref_id) : undefined;
          // Service notifications have no actor: their own title ("Pharmacies de garde à Cocody").
          const headline = !actor && d?.title ? d.title(lang) : t.notifications[n.type];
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
                    {actor ? headline : <span className="font-semibold">{headline}</span>}
                    <span className="whitespace-nowrap text-muted"> · {timeAgo(n.created_at, lang)}</span>
                  </p>
                  {post && <p className="mt-1 line-clamp-2 text-[15px] leading-snug text-muted">{post.text}</p>}
                  {d && <p className="mt-1 line-clamp-3 text-[15px] leading-snug text-muted">{d.text(lang)}</p>}
                </div>
              </>
            ),
          };
        })}
      />
    </>
  );
}
