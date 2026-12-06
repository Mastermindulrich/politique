import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { LiveRoom } from "@/app/components/live/live-room";
import { fetchLiveByPost } from "@/lib/data/lives";
import { fetchPost } from "@/lib/data/posts";
import { getLang } from "@/lib/lang";
import { roomPublicKey } from "@/lib/live";
import { liveComments, liveState } from "@/lib/live-server";
import { createClient, getViewer } from "@/lib/supabase/server";

const UUID = /^[0-9a-f-]{36}$/;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!UUID.test(id)) return {};
  const post = await fetchPost(await createClient(), id, null).catch(() => null);
  // Link previews are fetched without a language cookie, so they stay in French.
  const fr = (await getLang()) === "fr";
  if (!post || post.deleted_at) return { title: fr ? "En direct" : "Live" };
  const title = fr ? `${post.author.display_name} est en direct sur POLITIQUE` : `${post.author.display_name} is live on POLITIQUE`;
  const description = post.text.slice(0, 200) || (fr ? "Regardez le direct et commentez." : "Watch the live and comment.");
  return { title, description, openGraph: { title, description, type: "video.other" } };
}

/**
 * The live room, at the address of the post that announced the live (so one link works before,
 * during and after). Open to visitors: they watch, and are asked to log in to write.
 */
export default async function LiveRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const supabase = await createClient();
  const [post, live] = await Promise.all([fetchPost(supabase, id, viewer?.id ?? null), fetchLiveByPost(supabase, id)]);
  if (!post) notFound();
  // An ordinary post, or a live that no longer exists: its page.
  if (!live) redirect(`/p/${id}`);
  // Over, removed or hidden: the post page says so and keeps the replies.
  if (post.deleted_at || post.is_hidden || live.status !== "live") redirect(`/p/${id}`);
  const [state, comments] = await Promise.all([liveState(live.id).catch(() => null), liveComments(live.id).catch(() => [])]);
  if (!state || state.status !== "live") redirect(`/p/${id}`);
  const me = viewer
    ? {
        person: { id: viewer.id, handle: viewer.handle, display_name: viewer.display_name, avatar_url: viewer.avatar_url, verified: viewer.verified, account_type: viewer.account_type, is_owner: viewer.is_owner },
        staff: Boolean(viewer.is_admin || viewer.is_owner || viewer.is_moderator),
      }
    : null;
  return <LiveRoom liveId={live.id} postId={id} lang={lang} me={me} initial={state} initialComments={comments} jwk={roomPublicKey()} title={post.text} />;
}
