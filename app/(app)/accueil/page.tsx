import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { redirect } from "next/navigation";
import { Feed } from "@/app/components/feed";
import { BellLink } from "@/app/components/shell/nav";
import { Tabs } from "@/app/components/shell/shell";
import { Avatar } from "@/app/components/ui/avatar";
import { fetchFollowing, fetchForYou } from "@/lib/data/posts";
import { loadFollowing, loadForYou } from "@/lib/feed-actions";
import { t as dict } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";
import { DiscoveriesBrowser } from "../decouvertes/browser";
import { HomeComposer } from "./home-composer";
import { LivesList } from "@/app/components/live/lives-list";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Accueil" : "Home" };
}

export default async function HomePage({ searchParams }: { searchParams: Promise<{ fil?: string; district?: string; q?: string }> }) {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion");
  const { fil, district, q } = await searchParams;
  const following = fil === "abonnements";
  // Third tab on phones: the commune showcases, a key feature, one tap from home. Wider screens
  // already have Découvertes in the sidebar, so the tab is hidden there.
  const discover = fil === "decouvertes";
  // "En direct": who is live right now, like the Live tab of the big apps (lib/data/lives.ts).
  const live = fil === "direct";
  const t = dict(viewer.lang);
  const supabase = await createClient();
  const posts = discover || live ? [] : following ? await fetchFollowing(supabase, viewer.id) : await fetchForYou(supabase, viewer.id);

  return (
    <>
      <span id="top" />
      <div data-tour="feed-tabs" className="bar sticky top-0 z-30 border-b">
        <h1 className="sr-only">{t.nav.home}</h1>
        {/* Phones: the flag sits above the tabs, like the app icon. Tapping it scrolls back to the top. */}
        <div className="relative sm:hidden">
          <a href="#top" aria-hidden="true" tabIndex={-1} className="flex h-12 items-center justify-center">
            <span className="flag !h-7 !w-7 !rounded-lg"><span /><span /><span /></span>
          </a>
          {/* Notifications live here on phones, not in the bottom bar: one tap from home. */}
          <BellLink label={t.nav.notifications} className="!absolute left-3 top-1" />
        </div>
        <Tabs
          label={viewer.lang === "fr" ? "Fils" : "Feeds"}
          pager
          preview={!viewer.low_data}
          items={[
            { href: "/accueil", label: t.feed.forYou, on: !following && !discover && !live },
            { href: "/accueil?fil=abonnements", label: t.feed.following, on: following },
            { href: "/accueil?fil=direct", label: viewer.lang === "fr" ? "En direct" : "Live", on: live },
            { href: "/accueil?fil=decouvertes", label: viewer.lang === "fr" ? "Découvertes" : "Discoveries", on: discover, phoneOnly: true },
          ]}
        />
      </div>

      {live ? (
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
