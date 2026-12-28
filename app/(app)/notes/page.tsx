import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { redirect } from "next/navigation";
import { NoteItem, type NoteRow } from "@/app/components/notes/note-list";
import { PostCard } from "@/app/components/post/post-card";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { Tabs } from "@/app/components/shell/tabs";
import { NOTE_TEXT } from "@/lib/context-notes";
import { hydratePosts } from "@/lib/data/posts";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Post } from "@/lib/types";
import { must } from "@/lib/must-read";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Notes de contexte" : "Context notes" };
}

/**
 * Notes de contexte (after X's Community Notes): notes waiting for ratings, each under its post,
 * and the member's own notes with how they are doing.
 */
export default async function NotesPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const lang = viewer.lang;
  const n = NOTE_TEXT[lang];
  const mineTab = (await searchParams).vue === "miennes";
  const supabase = await createClient();

  const res = mineTab ? await supabase.rpc("my_notes") : await supabase.rpc("notes_to_rate", { lim: 20 });
  must(res, "notes");
  const rows = (res.error ? [] : res.data ?? []) as (NoteRow & { post_id: string })[];
  const postIds = Array.from(new Set(rows.map((r) => r.post_id)));
  const { data: postRows } = postIds.length ? await supabase.from("posts").select("*").in("id", postIds).is("deleted_at", null) : { data: [] };
  const posts = new Map((await hydratePosts(supabase, (postRows ?? []) as Post[], viewer.id)).map((p) => [p.id, p]));

  return (
    <>
      <PageHeader title={n.section} subtitle={n.hub} back="/explorer" />
      <Tabs
        label={n.section}
        items={[
          { href: "/notes", label: n.toRate, on: !mineTab },
          { href: "/notes?vue=miennes", label: n.mine, on: mineTab },
        ]}
      />
      {!mineTab && (
        <details className="border-b border-line px-4 py-3 text-[14px]">
          <summary className="cursor-pointer font-semibold text-green-deep">{n.how}</summary>
          <p className="mt-2 leading-snug text-muted">{n.howBody}</p>
          <p className="mt-2 leading-snug text-muted">{n.anonymous}</p>
        </details>
      )}
      {res.error ? (
        <Empty>{lang === "fr" ? "Les notes de contexte arrivent bientôt." : "Context notes are coming soon."}</Empty>
      ) : rows.length === 0 ? (
        <Empty>{mineTab ? n.empty : n.emptyQueue}</Empty>
      ) : (
        <ul>
          {rows.map((r) => {
            const post = posts.get(r.post_id);
            return (
              <li key={r.id} className="border-b-8 border-paper">
                {post ? (
                  <PostCard post={post} viewerId={viewer.id} lang={lang} lowData={viewer.low_data} variant="compact" />
                ) : (
                  <p className="px-4 pt-3 text-[13px] text-muted">{lang === "fr" ? "Publication supprimée" : "Post deleted"}</p>
                )}
                <ul className="bg-card">
                  <NoteItem note={{ ...r, can_rate: !mineTab, mine: mineTab, my_rating: null }} lang={lang} showStatus={mineTab} />
                </ul>
                {mineTab && (
                  <Link href={`/p/${r.post_id}#notes`} className="block px-4 pb-3 text-[13px] font-semibold text-green-deep">
                    {lang === "fr" ? "Voir la publication" : "See the post"}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
