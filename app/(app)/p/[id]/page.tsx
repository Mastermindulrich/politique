import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { notFound } from "next/navigation";
import { ReplyBox } from "./reply-box";
import { HiddenReplies } from "./hidden-replies";
import { ReplySummary } from "./reply-summary";
import { replyPolicyLabel } from "@/lib/reply-policy";
import { PostNotes, type NoteRow } from "@/app/components/notes/note-list";
import { PostCard } from "@/app/components/post/post-card";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { fetchPost, fetchThread } from "@/lib/data/posts";
import { t as dict } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return {};
  const supabase = await createClient();
  const post = await fetchPost(supabase, id, null).catch(() => null);
  // Link previews are fetched without a language cookie, so they stay in French; the tab follows the reader.
  const fr = (await getLang()) === "fr";
  if (!post || post.deleted_at) return { title: fr ? "Publication" : "Post" };
  const title = `${post.author.display_name} ${fr ? "sur" : "on"} POLITIQUE`;
  const description = post.text.slice(0, 200);
  return { title, description, openGraph: { title, description, type: "article" } };
}

export default async function PostPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ note?: string }> }) {
  const { id } = await params;
  const startNote = (await searchParams).note === "1";
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const t = dict(lang);
  const supabase = await createClient();
  const post = await fetchPost(supabase, id, viewer?.id ?? null);
  if (!post) notFound();
  const isMod = Boolean(viewer?.is_moderator || viewer?.is_admin);
  const canLabel = isMod || Boolean(viewer?.verified && viewer.account_type === "media");

  if (post.deleted_at) {
    return (
      <>
        <PageHeader title={t.post.thread} back="/accueil" />
        <Empty>{t.post.deleted}</Empty>
      </>
    );
  }

  const { ancestors, replies } = await fetchThread(supabase, post, viewer?.id ?? null);
  const root = ancestors[0] ?? post;
  const [, gate, notesRes] = await Promise.all([
    supabase.rpc("record_views", { ids: [post.id] }),
    // Before 0022 runs the function does not exist: everyone may reply, as before.
    viewer ? supabase.rpc("can_reply", { parent: post.id }) : Promise.resolve({ data: false, error: null }),
    // Notes de contexte (0023); before it runs, the section is simply left out.
    viewer ? supabase.rpc("notes_for_post", { pid: post.id }) : Promise.resolve({ data: null, error: null }),
  ]);
  const notes = (notesRes.error ? null : notesRes.data) as NoteRow[] | null;
  const canReply = Boolean(viewer) && (gate.error ? true : gate.data !== false);
  const rootPolicy = root.reply_policy ?? "everyone";
  const shown = replies.filter((r) => !r.hidden_by_author);
  const tucked = replies.filter((r) => r.hidden_by_author);

  return (
    <>
      <PageHeader title={t.post.thread} back={viewer ? "/accueil" : "/explorer"} />
      {ancestors.map((a) => (
        <PostCard key={a.id} post={a} viewerId={viewer?.id ?? null} lang={lang} lowData={viewer?.low_data} variant="thread" isModerator={isMod} />
      ))}
      {/* The page is about replying, as on X: the reply box comes straight after the post. Notes and
          fact-check labels are proposed from the post's ⋯ menu; notes already written fold into
          one quiet row below the box. */}
      <PostCard post={post} viewerId={viewer?.id ?? null} lang={lang} lowData={viewer?.low_data} variant="detail" isModerator={isMod} canLabel={canLabel} noteDone={Boolean(notes?.some((x) => x.mine))} startNote={startNote && Boolean(notes)} />
      {viewer && canReply && (
        <div className="border-b border-line px-4 py-3">
          <ReplyBox lang={lang} parentId={post.id} replyTo={post.author.handle} />
        </div>
      )}
      {viewer && !canReply && rootPolicy !== "everyone" && (
        <p className="border-b border-line px-4 py-3.5 text-[14px] text-muted">{replyPolicyLabel(rootPolicy, lang, "note")}.</p>
      )}
      {viewer && notes && <PostNotes postId={post.id} lang={lang} notes={notes} />}
      <h2 className="sr-only">{t.post.replies}</h2>
      {viewer && shown.length >= 5 && <ReplySummary lang={lang} replies={shown.slice(0, 60).map((r) => r.text).filter(Boolean)} />}
      {shown.map((r) => (
        <PostCard key={r.id} post={r} viewerId={viewer?.id ?? null} lang={lang} lowData={viewer?.low_data} isModerator={isMod} rootAuthorId={root.author_id} />
      ))}
      {tucked.length > 0 && (
        <HiddenReplies lang={lang} count={tucked.length}>
          {tucked.map((r) => (
            <PostCard key={r.id} post={r} viewerId={viewer?.id ?? null} lang={lang} lowData={viewer?.low_data} isModerator={isMod} rootAuthorId={root.author_id} />
          ))}
        </HiddenReplies>
      )}
    </>
  );
}
