import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { redirect } from "next/navigation";
import { Feed } from "@/app/components/feed";
import { PageHeader } from "@/app/components/shell/shell";
import { fetchBookmarks } from "@/lib/data/posts";
import { loadBookmarks } from "@/lib/feed-actions";
import { t as dict } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Signets" : "Saved" };
}

export default async function BookmarksPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const t = dict(viewer.lang);
  const posts = await fetchBookmarks(await createClient(), viewer.id);
  return (
    <>
      <PageHeader title={t.nav.bookmarks} subtitle={t.common.private} />
      <Feed cacheKey="feed:signets" initial={posts} viewerId={viewer.id} lang={viewer.lang} lowData={viewer.low_data} loadMore={loadBookmarks} empty={viewer.lang === "fr" ? "Enregistrez une publication depuis son menu pour la retrouver ici." : "Bookmark a post from its menu to find it here."} />
    </>
  );
}
