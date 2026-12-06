import { messagePreview } from "@/lib/dm-media";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { GroupAvatar } from "@/app/components/ui/group-avatar";
import { S } from "@/app/components/ui/icons-social";
import { NameBadge } from "@/app/components/ui/badge";
import { fetchConversations } from "@/lib/data/messages";
import { t as dict, timeAgo } from "@/lib/i18n";
import { social } from "@/lib/i18n-social";
import { createClient, getViewer } from "@/lib/supabase/server";
import { KeepFresh } from "./keep-fresh";
import { ConversationList } from "./list";

export const metadata: Metadata = { title: "Messages" };

export default async function MessagesPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const lang = viewer.lang;
  const t = dict(lang);
  const s = social(lang);
  const conversations = await fetchConversations(await createClient(), viewer.id);
  return (
    <>
      <KeepFresh renderedAt={Date.now()} />
      <PageHeader title={t.messages.title}>
        <Link href="/messages/nouveau" data-tour="dm-new" aria-label={s.messages.new} title={s.messages.new} className="tap -mr-2 flex h-9 w-9 flex-none items-center justify-center rounded-full text-green-deep hover:bg-green-soft">
          <S.compose className="h-[21px] w-[21px]" />
        </Link>
      </PageHeader>
      {conversations.length === 0 ? (
        <Empty>
          <p>{t.messages.empty}</p>
          <Link href="/messages/nouveau" className="btn-primary btn-sm mt-5 inline-flex">{s.messages.new}</Link>
        </Empty>
      ) : (
        <ConversationList
          lang={lang}
          rows={conversations.map((c) => {
            const me = c.members.find((m) => m.user_id === viewer.id);
            const others = c.members.filter((m) => m.user_id !== viewer.id);
            const other = others[0]?.profile;
            return {
              id: c.id,
              href: `/messages/${c.id}`,
              title: c.title ?? (others.map((o) => o.profile.display_name).join(", ") || s.messages.emptyGroup),
              preview:
                (c.last_message?.sender_id === viewer.id ? `${t.messages.you} : ` : "") +
                (c.last_message
                  ? messagePreview(c.last_message.text, c.last_message.media, lang)
                  : c.is_group
                    ? `${c.members.length} ${s.messages.members}`
                    : ""),
              time: c.last_message_at ? timeAgo(c.last_message_at, lang) : "",
              // Marked unread by hand counts as unread even though it has been read.
              unread: Boolean(c.marked_unread) || Boolean(c.last_message_at && (!me?.last_read_at || me.last_read_at < c.last_message_at)),
              at: c.last_message_at ? Date.parse(c.last_message_at) : 0,
              pinned: Boolean(c.pinned_at),
              archived: Boolean(c.archived_at),
              muted: Boolean(c.muted),
              avatar: <GroupAvatar people={c.is_group ? others.map((o) => o.profile) : other ? [other] : []} size={52} />,
              badge: !c.is_group && other ? <NameBadge p={other} size={16} lang={lang} /> : null,
            };
          })}
        />
      )}
    </>
  );
}
