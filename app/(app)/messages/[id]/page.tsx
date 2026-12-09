import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Avatar } from "@/app/components/ui/avatar";
import { GroupAvatar } from "@/app/components/ui/group-avatar";
import { NameBadge } from "@/app/components/ui/badge";
import { fetchConversation, fetchReactions, markRead, signAttachments, signGroupPhotos } from "@/lib/data/messages";
import { groupWords } from "@/lib/i18n-groups";
import { createClient, getViewer } from "@/lib/supabase/server";
import { CallButtons, GroupCallButtons } from "@/app/components/call/call-buttons";
import { social } from "@/lib/i18n-social";
import { Chat } from "./chat";
import { BackButton } from "@/app/components/shell/back-button";
import { ChatViewport } from "./chat-viewport";
import { ChatSearch } from "./chat-search";

export const metadata: Metadata = { title: "Messages" };

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const supabase = await createClient();
  const data = await fetchConversation(supabase, id, viewer.id);
  if (!data) notFound();
  const [urls, reactions, photos] = await Promise.all([signAttachments(supabase, data.messages), fetchReactions(supabase, id, data.messages), signGroupPhotos(supabase, [data.conversation])]);
  // How far the viewer had read before this visit: the chat opens on the first message they had
  // not seen, so it has to be read before it is overwritten below.
  const me = data.me;
  const lastReadAt = me?.last_read_at ?? null;
  const reads = Object.fromEntries(
    data.conversation.members.filter((m) => m.user_id !== viewer.id).map((m) => [m.user_id, m.read_receipt_at ?? null]),
  );
  // How far each other member's phone or browser has received it (the second tick).
  const delivered = Object.fromEntries(
    data.conversation.members.filter((m) => m.user_id !== viewer.id).map((m) => [m.user_id, m.delivered_at ?? null]),
  );
  const receipts = viewer.read_receipts !== false;
  await markRead(supabase, id, viewer.id, receipts);
  const others = data.conversation.members.filter((m) => m.user_id !== viewer.id);
  const other = others[0]?.profile;
  const group = data.conversation.is_group;
  const s = social(viewer.lang);
  const g = groupWords(viewer.lang);
  const title = data.conversation.title ?? (others.map((o) => o.profile.display_name).join(", ") || (group ? s.messages.emptyGroup : g.deletedAccount));
  const photo = data.conversation.photo_path ? photos[data.conversation.photo_path] ?? null : null;
  const admin = me?.role === "admin";
  // Left the group or removed from it: read only, up to then, as on WhatsApp (0033).
  const left = Boolean(data.conversation.left_at);
  // Under the group's name, who is in it, as on WhatsApp: "Awa, Yao, Vous".
  const names = left ? g.notMemberShort : [...others.map((o) => o.profile.display_name.split(" ")[0]), g.you].join(", ");
  // A group whose admins keep the floor: the message box gives way to a line saying so.
  const canSend = !group || !data.conversation.send_admins_only || admin;

  return (
    <ChatViewport>
      {/* Liquid Glass: the header floats over the conversation, which scrolls on underneath it. */}
      <div className="chat-head bar absolute inset-x-0 top-0 z-30 flex min-h-[56px] items-center gap-3 border-b px-3 py-2 sm:px-4" style={{ paddingTop: "max(env(safe-area-inset-top), 8px)" }}>
        {/* A real back: the list comes back where it was, and the phone's back gesture agrees. */}
        <BackButton to="/messages" label={viewer.lang === "fr" ? "Retour" : "Back"} className="glass-btn -ml-1">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></svg>
        </BackButton>
        {group && (
          // The group's name opens its info page: members, admins, photo, settings, leaving.
          <Link href={`/messages/${id}/infos`} aria-label={g.info} className="flex min-w-0 flex-1 items-center gap-3">
            <GroupAvatar photo={photo} group people={others.map((o) => o.profile)} size={38} />
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-bold">{title}</span>
              <span className="block truncate text-[13px] text-muted">{names}</span>
            </span>
          </Link>
        )}
        {!group && !other && (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <GroupAvatar people={[]} size={38} />
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-bold">{title}</span>
              <span className="block truncate text-[13px] text-muted">{g.deletedHint}</span>
            </span>
          </div>
        )}
        {!group && other && (
          <Link href={`/u/${other.handle}`} className="flex min-w-0 items-center gap-3">
            <Avatar src={other.avatar_url} name={other.display_name} size={38} />
            <span className="min-w-0">
              <span className="flex items-center gap-1 text-[15px] font-bold"><span className="truncate">{title}</span><NameBadge p={other} size={16} lang={viewer.lang} /></span>
              <span className="block truncate text-[13px] text-muted">@{other.handle}</span>
            </span>
          </Link>
        )}
        <div className="ml-auto flex flex-none items-center gap-1">
          <ChatSearch conversationId={id} viewerId={viewer.id} lang={viewer.lang} people={data.conversation.members.map((m) => m.profile)} />
          {!group && others.length === 1 && other && <CallButtons conversationId={id} peer={{ id: other.id, display_name: other.display_name, handle: other.handle, avatar_url: other.avatar_url }} lang={viewer.lang} />}
          {group && !left && others.length > 0 && <GroupCallButtons conversationId={id} title={data.conversation.title ?? null} lang={viewer.lang} />}
        </div>
      </div>
      <Chat
        conversationId={id}
        viewerId={viewer.id}
        lang={viewer.lang}
        initial={data.messages}
        initialUrls={urls}
        initialReactions={reactions}
        gifs={Boolean(process.env.GIPHY_API_KEY)}
        members={data.conversation.members.map((m) => m.profile)}
        lastReadAt={lastReadAt}
        initialReads={reads}
        receipts={receipts}
        initialDelivered={delivered}
        isGroup={group}
        canSend={!left && canSend && (group || Boolean(other))}
        closedNote={left ? g.notMember : !canSend ? g.onlyAdminsSend : !group && !other ? g.deletedHint : null}
      />
    </ChatViewport>
  );
}
