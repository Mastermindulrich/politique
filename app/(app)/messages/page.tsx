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
import { eventActor, eventText, groupWords } from "@/lib/i18n-groups";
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
  const g = groupWords(lang);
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
            const last = c.last_message;
            const lastBy = last ? c.members.find((m) => m.user_id === last.sender_id)?.profile : undefined;
            // In a group, whose message it was: "Awa : ..." (WhatsApp's "Awa: ...").
            const by = !last || last.kind === "system" ? "" : last.sender_id === viewer.id ? `${t.messages.you} : ` : c.is_group && lastBy ? `${lastBy.display_name.split(" ")[0]} : ` : "";
            return {
              id: c.id,
              href: `/messages/${c.id}`,
              // A one-to-one conversation whose other person deleted their account says so; a group
              // without a name goes by its members' names.
              title: c.title ?? (others.map((o) => o.profile.display_name).join(", ") || (c.is_group ? s.messages.emptyGroup : g.deletedAccount)),
              preview:
                by +
                (last
                  ? last.kind === "system"
                    ? eventText(last.meta, eventActor(last.meta, last.sender_id, viewer.id, () => lastBy?.display_name, lang), lang, viewer.id, last.sender_id)
                    : messagePreview(last.text, last.media, lang)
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
              avatar: <GroupAvatar photo={c.photo_url} group={c.is_group} people={c.is_group ? others.map((o) => o.profile) : other ? [other] : []} size={52} />,
              badge: !c.is_group && other ? <NameBadge p={other} size={16} lang={lang} /> : null,
            };
          })}
        />
      )}
    </>
  );
}
