import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { redirect } from "next/navigation";
import { Feed } from "@/app/components/feed";
import { Tabs } from "@/app/components/shell/shell";
import { PullLogo } from "@/app/components/shell/in-app";
import { Avatar } from "@/app/components/ui/avatar";
import { fetchFollowing, fetchForYou } from "@/lib/data/posts";
import { loadFollowing, loadForYou } from "@/lib/feed-actions";
import { t as dict } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";
import { DiscoveriesBrowser } from "../decouvertes/browser";
import { JobsBrowser } from "../demarches/emplois/browser";
import { HomeBar } from "./home-bar";
import { HomeComposer } from "./home-composer";
import { LivesList } from "@/app/components/live/lives-list";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Accueil" : "Home" };
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ fil?: string; district?: string; q?: string; commune?: string; type?: string; quand?: string; p?: string }> }) {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const sp = await searchParams;
  const { fil, district, q } = sp;
  const following = fil === "abonnements";
  // Third tab on phones: the commune showcases, a key feature, one tap from home. Wider screens
  // already have Découvertes in the sidebar, so the tab is hidden there.
  const discover = fil === "decouvertes";
  // "En direct": who is live right now, like the Live tab of the big apps (lib/data/lives.ts).
  const live = fil === "direct";
  // Last panel on the right: jobs and exams (Ulrich, 2026-12-07). Swipe all the way to find work.
  const jobs = fil === "emplois";
  const t = dict(viewer.lang);
  const supabase = await createClient();
  const posts = discover || live || jobs ? [] : following ? await fetchFollowing(supabase, viewer.id) : await fetchForYou(supabase, viewer.id);

  return (
    <>
      <span id="top" />
      {/* Phones: the logo centred above the feeds, in a slim row of its own. Notifications are in the
          menu (the picture at the bottom right, with their count on it), so the top needs no bell. */}
      <HomeBar feed={fil ?? ""} data-tour="feed-tabs" className="bar sticky top-0 z-30 border-b">
        <h1 className="sr-only">{t.nav.home}</h1>
        {/* Tapping the logo brings the feed back to its top. It is drawn live, not an image, so its
            seats wave while the page refreshes (pull to refresh in the apps). */}
        <a href="#top" aria-label={viewer.lang === "fr" ? "Revenir en haut" : "Back to top"} className="flex h-9 items-end justify-center sm:hidden">
          <span className="home-logo press"><PullLogo /></span>
        </a>
        <Tabs
          label={viewer.lang === "fr" ? "Fils" : "Feeds"}
          pager
          dense
          preview={!viewer.low_data}
          items={[
            { href: "/accueil", label: t.feed.forYou, on: !following && !discover && !live && !jobs },
            { href: "/accueil?fil=abonnements", label: t.feed.following, on: following },
            { href: "/accueil?fil=direct", label: viewer.lang === "fr" ? "En direct" : "Live", on: live },
            { href: "/accueil?fil=decouvertes", label: viewer.lang === "fr" ? "Découvertes" : "Discoveries", on: discover, phoneOnly: true },
            { href: "/accueil?fil=emplois", label: viewer.lang === "fr" ? "Emplois" : "Jobs", on: jobs },
          ]}
        />
      </HomeBar>

      {jobs ? (
        <JobsBrowser viewer={viewer} lang={viewer.lang} path="/accueil" fil="emplois" sp={sp} />
      ) : live ? (
        <LivesList viewer={viewer} lang={viewer.lang} which="now" />
      ) : discover ? (
        <DiscoveriesBrowser viewer={viewer} lang={viewer.lang} path="/accueil" fil="decouvertes" district={district} q={q} />
      ) : (
        <>
          <div className="hidden gap-3 border-b border-line px-4 py-3 sm:flex">
            <Avatar src={viewer.avatar_url} name={viewer.display_name} size={40} />
            <div className="min-w-0 flex-1">
              <HomeComposer lang={viewer.lang} defaultCommuneId={null} />
            </div>
          </div>

          <Feed
            key={following ? "following" : "foryou"}
            cacheKey={following ? "feed:following" : "feed:foryou"}
            initial={posts}
            viewerId={viewer.id}
            lang={viewer.lang}
            lowData={viewer.low_data}
            isModerator={viewer.is_moderator || viewer.is_admin}
            showReason={!following}
            loadMore={following ? loadFollowing : loadForYou}
            empty={following ? t.feed.emptyFollowing : t.feed.empty}
          />
        </>
      )}
    </>
  );
}
