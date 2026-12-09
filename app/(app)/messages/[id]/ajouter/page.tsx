import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { PeoplePicker } from "@/app/(app)/messages/nouveau/people-picker";
import { fetchConversation } from "@/lib/data/messages";
import { groupWords } from "@/lib/i18n-groups";
import { createClient, getViewer } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Messages" };

/** Adding people to a group: the "new message" picker, with the members already in it marked. */
export default async function AddMembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const data = await fetchConversation(await createClient(), id, viewer.id);
  if (!data || !data.conversation.is_group) notFound();
  if (data.conversation.left_at) redirect(`/messages/${id}/infos`);
  return (
    <>
      <PageHeader title={groupWords(viewer.lang).addTitle} back={`/messages/${id}/infos`} />
      <PeoplePicker lang={viewer.lang} addTo={{ conversationId: id, members: data.conversation.members.map((m) => m.user_id) }} />
    </>
  );
}
