import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { fetchConversation, fetchSharedMedia, isMuted, signGroupPhotos } from "@/lib/data/messages";
import { groupWords } from "@/lib/i18n-groups";
import { social } from "@/lib/i18n-social";
import { createClient, getViewer } from "@/lib/supabase/server";
import { GroupInfo } from "./group-info";

export const metadata: Metadata = { title: "Messages" };

/** WhatsApp's group info: photo, name, description, notifications, media, settings, members, leave. */
export default async function GroupInfoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const supabase = await createClient();
  const data = await fetchConversation(supabase, id, viewer.id);
  if (!data) notFound();
  const c = data.conversation;
  if (!c.is_group) redirect(`/messages/${id}`);
  const [photos, media] = await Promise.all([signGroupPhotos(supabase, [c]), fetchSharedMedia(supabase, id)]);
  const g = groupWords(viewer.lang);
  const me = c.members.find((m) => m.user_id === viewer.id) as (typeof c.members)[number] & { muted?: boolean; muted_until?: string | null };
  const others = c.members.filter((m) => m.user_id !== viewer.id);
  const title = c.title ?? (others.map((o) => o.profile.display_name).join(", ") || social(viewer.lang).messages.emptyGroup);
  return (
    <>
      <PageHeader title={g.info} back={`/messages/${id}`} />
      <GroupInfo
        lang={viewer.lang}
        viewerId={viewer.id}
        conversation={{
          id,
          title,
          named: Boolean(c.title),
          description: c.description ?? null,
          photo: c.photo_path ? photos[c.photo_path] ?? null : null,
          createdBy: c.created_by ?? null,
          createdAt: c.created_at ?? null,
          infoAdminsOnly: Boolean(c.info_admins_only),
          sendAdminsOnly: Boolean(c.send_admins_only),
          addAdminsOnly: Boolean(c.add_admins_only),
        }}
        members={c.members.map((m) => ({ ...m.profile, role: m.role ?? "member", joined_at: m.joined_at ?? null }))}
        mute={{ muted: isMuted(me), until: isMuted(me) ? me?.muted_until ?? null : null }}
        media={media.items.map((i) => ({ id: `${i.message_id}:${i.a.path}`, url: media.urls[i.a.path] ?? null, kind: i.a.type, name: i.a.name ?? "" }))}
      />
    </>
  );
}
