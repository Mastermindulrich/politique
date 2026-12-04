import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Avatar } from "@/app/components/ui/avatar";
import { GroupAvatar } from "@/app/components/ui/group-avatar";
import { NameBadge } from "@/app/components/ui/badge";
import { fetchConversation, fetchReactions, signAttachments } from "@/lib/data/messages";
import { createClient, getViewer } from "@/lib/supabase/server";
import { CallButtons } from "@/app/components/call/call-buttons";
import { social } from "@/lib/i18n-social";
import { Chat } from "./chat";
import { LeaveGroup } from "./leave-group";
import { BackButton } from "@/app/components/shell/back-button";
import { ChatViewport } from "./chat-viewport";
import { ChatSearch } from "./chat-search";

export const metadata: Metadata = { title: "Messages" };

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion");
  const supabase = await createClient();
  const data = await fetchConversation(supabase, id, viewer.id);
  if (!data) notFound();
  const [urls, reactions] = await Promise.all([signAttachments(supabase, data.messages), fetchReactions(supabase, id, data.messages)]);
  // How far the viewer had read before this visit: the chat opens on the first message they had
  // not seen, so it has to be read before it is overwritten below.
  const me = data.conversation.members.find((m) => m.user_id === viewer.id);
  const lastReadAt = me?.last_read_at ?? null;
  const reads = Object.fromEntries(
    data.conversation.members.filter((m) => m.user_id !== viewer.id).map((m) => [m.user_id, m.read_receipt_at ?? null]),
  );
  const receipts = viewer.read_receipts !== false;
  const now = new Date().toISOString();
  // read_receipt_at is what the others are shown, and is only written for a member who sends
  // receipts (see migration 0017). last_read_at is this member's own place, and always is.
  await supabase
    .from("conversation_members")
    .update(receipts ? { last_read_at: now, marked_unread: false, read_receipt_at: now } : { last_read_at: now, marked_unread: false })
    .eq("conversation_id", id)
    .eq("user_id", viewer.id);
  const others = data.conversation.members.filter((m) => m.user_id !== viewer.id);
  const other = others[0]?.profile;
  const group = data.conversation.is_group;
  const s = social(viewer.lang);
  const title = data.conversation.title ?? (others.map((o) => o.profile.display_name).join(", ") || s.messages.emptyGroup);

  return (
    <ChatViewport>
      <div className="z-10 flex min-h-[56px] flex-none items-center gap-3 border-b border-line/70 bg-bg/85 px-3 py-2 backdrop-blur-xl sm:px-4" style={{ paddingTop: "max(env(safe-area-inset-top), 8px)" }}>
        {/* A real back: the list comes back where it was, and the phone's back gesture agrees. */}
        <BackButton to="/messages" label={viewer.lang === "fr" ? "Retour" : "Back"} className="tap relative -ml-1 flex h-9 w-9 before:absolute before:-inset-1 before:content-[''] flex-none items-center justify-center rounded-full hover:bg-paper active:bg-line/70">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></svg>
        </BackButton>
        {group && (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <GroupAvatar people={others.map((o) => o.profile)} size={38} />
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-bold">{title}</span>
              <span className="block truncate text-[13px] text-muted">{data.conversation.members.length} {s.messages.members}</span>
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
          {group && <LeaveGroup conversationId={id} lang={viewer.lang} />}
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
      />
    </ChatViewport>
  );
}
