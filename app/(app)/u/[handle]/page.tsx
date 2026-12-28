/* eslint-disable @next/next/no-img-element */
import { LivePill } from "@/app/components/live/live-card";
import { SmartImg } from "@/app/components/ui/smart-img";
import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Feed } from "@/app/components/feed";
import { Empty, PageHeader, Tabs } from "@/app/components/shell/shell";
import { Avatar } from "@/app/components/ui/avatar";
import { NameBadge, TypeChip } from "@/app/components/ui/badge";
import { I } from "@/app/components/ui/icons";
import { communeById } from "@/lib/ci-geo";
import { fetchProfilePosts, officeTerms, termYears } from "@/lib/data/posts";
import { loadProfile } from "@/lib/feed-actions";
import { formatCount, plural, t as dict } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Official, Profile } from "@/lib/types";
import { ProfileActions } from "./profile-actions";
import { officialTitle, officialNote } from "@/lib/official-title";
import { handleWords } from "@/lib/not-found-words";

/** Up to 4 accounts whose handle or name contains the longest word asked (3 letters or more). */
async function nearProfiles(words: string) {
  const word = words.split(" ").sort((a, b) => b.length - a.length)[0] ?? "";
  if (word.length < 3) return [];
  const supabase = await createClient();
  const like = `%${word.replace(/[%_,()]/g, "")}%`;
  const { data } = await supabase
    .from("profiles")
    .select("id, handle, display_name, avatar_url, verified, account_type, is_owner")
    .or(`handle.ilike.${like},display_name.ilike.${like}`)
    .order("followers_count", { ascending: false })
    .limit(4);
  return ((data ?? []) as Profile[]).filter((p) => /^[a-z0-9_]{3,20}$/.test(p.handle));
}

type Tab = "posts" | "replies" | "media" | "likes";

async function getProfile(handle: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("profiles").select("*").eq("handle", handle.toLowerCase()).maybeSingle();
  // "This profile does not exist" only when the database said so, not when it did not answer.
  if (error) throw new Error(`profile: ${error.message}`);
  return data as Profile | null;
}

export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }): Promise<Metadata> {
  const { handle } = await params;
  const p = await getProfile(decodeURIComponent(handle)).catch(() => null);
  // A handle nobody has (or had) answers "this profile does not exist": keep it out of search engines.
  if (!p) return { title: (await getLang()) === "fr" ? "Profil" : "Profile", robots: { index: false, follow: true } };
  return { title: `${p.display_name} (@${p.handle})`, description: p.bio ?? undefined };
}

export default async function ProfilePage({ params, searchParams }: { params: Promise<{ handle: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { handle } = await params;
  const { tab: rawTab } = await searchParams;
  const tab: Tab = rawTab === "replies" || rawTab === "media" || rawTab === "likes" ? rawTab : "posts";
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const t = dict(lang);
  const profile = await getProfile(decodeURIComponent(handle));
  if (!profile) {
    // A mistyped or changed handle: offer the accounts it most looks like, and a search.
    const asked = handleWords(decodeURIComponent(handle));
    const near = asked ? await nearProfiles(asked).catch(() => []) : [];
    return (
      <>
        <PageHeader title={t.nav.profile} back="/explorer" />
        <Empty>{t.profile.notFound}</Empty>
        {near.length > 0 && (
          <section className="border-t border-line">
            <h2 className="px-4 pt-3 font-display text-[18px] font-bold">{lang === "en" ? "Did you mean" : "Vous cherchiez peut-être"}</h2>
            <ul>
              {near.map((p) => (
                <li key={p.id}>
                  <Link href={`/u/${p.handle}`} className="tap-row flex min-w-0 items-center gap-3 py-3 pl-4 pr-4">
                    <Avatar src={p.avatar_url} name={p.display_name} size={40} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1 text-[15px] font-bold"><span className="truncate">{p.display_name}</span><NameBadge p={p} size={16} lang={lang} /></span>
                      <span className="block truncate text-[13px] text-muted">@{p.handle}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {asked && (
          <div className="px-4 py-4 text-center">
            <Link href={`/explorer?q=${encodeURIComponent(asked)}`} className="btn-ghost btn-sm inline-flex items-center gap-1.5">
              <I.search className="h-4 w-4" />
              {lang === "en" ? `Search “${asked}”` : `Rechercher « ${asked} »`}
            </Link>
          </div>
        )}
      </>
    );
  }
  if (!/^[a-z0-9_]{3,20}$/.test(profile.handle)) notFound();

  const supabase = await createClient();
  const isMe = viewer?.id === profile.id;
  // An office account that changed hands: the earlier terms' posts are in its archives (0034).
  const terms = await officeTerms(supabase, profile.id);
  const [followRes, followsMeRes, blockRes, muteRes, officialsRes, posts, liveRes, askedRes, dmRes] = await Promise.all([
    viewer && !isMe ? supabase.from("follows").select("follower_id").eq("follower_id", viewer.id).eq("followee_id", profile.id).maybeSingle() : Promise.resolve({ data: null }),
    viewer && !isMe ? supabase.from("follows").select("follower_id").eq("follower_id", profile.id).eq("followee_id", viewer.id).maybeSingle() : Promise.resolve({ data: null }),
    // Like X: "i_blocked", "blocked_me", "both" or "none", only ever about the viewer.
    viewer && !isMe ? supabase.rpc("block_state", { other: profile.id }) : Promise.resolve({ data: "none" }),
    viewer && !isMe ? supabase.from("mutes").select("muter_id").eq("muter_id", viewer.id).eq("muted_id", profile.id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("officials").select("*").or(`profile_id.eq.${profile.id},personal_profile_id.eq.${profile.id}`),
    fetchProfilePosts(supabase, profile.id, tab, viewer?.id ?? null, undefined, terms.length > 0),
    // On air right now? (Nothing before migration 0028.)
    supabase.from("lives").select("post_id, viewers_now").eq("author_id", profile.id).eq("status", "live").not("post_id", "is", null).limit(1).maybeSingle(),
    // 0036: a follow request waiting for an answer, and whether this person takes messages from the viewer.
    viewer && !isMe && profile.protected ? supabase.from("follow_requests").select("follower_id").eq("follower_id", viewer.id).eq("followee_id", profile.id).maybeSingle() : Promise.resolve({ data: null }),
    viewer && !isMe ? supabase.rpc("dm_state", { other: profile.id }) : Promise.resolve({ data: null }),
  ]);
  // Protected posts: the page says so in place of the feed, to anyone the account has not accepted.
  const locked = Boolean(profile.protected) && !isMe && !followRes.data && !(viewer?.is_moderator || viewer?.is_admin);
  const onAir = (liveRes.data as { post_id: string; viewers_now: number } | null) ?? null;
  const officials = (officialsRes.data ?? []) as Official[];
  const blockState = (blockRes.data as string | null) ?? "none";
  const iBlocked = blockState === "i_blocked" || blockState === "both";
  const blockedMe = blockState === "blocked_me" || blockState === "both";
  const suspended = profile.suspended_until && new Date(profile.suspended_until) > new Date();
  const city = profile.shown_commune_id ? communeById.get(profile.shown_commune_id)?.name : null;
  const tabs: { key: Tab; label: string }[] = [
    { key: "posts", label: t.profile.posts },
    { key: "replies", label: t.profile.repliesTab },
    { key: "media", label: t.profile.media },
    { key: "likes", label: t.profile.likes },
  ];

  return (
    <>
      <PageHeader title={profile.display_name} subtitle={`${formatCount(profile.posts_count, lang)} ${plural(profile.posts_count, lang, lang === "fr" ? "publication" : "post", t.profile.posts.toLowerCase())}`} back={viewer ? "/accueil" : "/explorer"} />
      <div className="relative">
        <div className="h-32 bg-[linear-gradient(135deg,rgb(var(--green-soft))_0%,rgb(var(--paper))_55%,rgb(var(--orange-soft))_100%)] sm:h-44">
          {profile.banner_url && <SmartImg src={profile.banner_url} alt="" className="h-full w-full object-cover" />}
        </div>
        <div className="px-4">
          <div className="-mt-10 flex items-end justify-between sm:-mt-14">
            <Avatar src={profile.avatar_url} name={profile.display_name} size={96} className="border-4 border-bg" />
            <div className="pb-1">
              {isMe ? (
                <Link href="/parametres" className="btn-ghost btn-sm">{t.profile.edit}</Link>
              ) : (
                <ProfileActions
                  userId={profile.id}
                  lang={lang}
                  signedIn={Boolean(viewer)}
                  following={followRes.data ? true : askedRes.data ? "requested" : false}
                  followsMe={Boolean(followsMeRes.data)}
                  dmClosed={dmRes.data === "closed"}
                  blocked={iBlocked}
                  blockedMe={blockedMe}
                  muted={Boolean(muteRes.data)}
                  isModerator={Boolean(viewer?.is_moderator || viewer?.is_admin)}
                  suspended={Boolean(suspended)}
                />
              )}
            </div>
          </div>
          <div className="mt-3" data-tour="profile-name">
            <h2 className="flex items-center gap-1.5 font-display text-[22px] font-bold leading-tight">
              {profile.display_name}
              <NameBadge p={profile} size={22} lang={lang} verifiedTitle={t.profile.verified} profileHeader />
              {profile.protected && <span role="img" aria-label={lang === "fr" ? "Publications protégées" : "Protected posts"} title={lang === "fr" ? "Publications protégées" : "Protected posts"} className="text-muted"><I.lock className="h-[18px] w-[18px]" /></span>}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[15px] text-muted">
              <span>@{profile.handle}</span>
              {profile.account_type !== "citoyen" && <TypeChip type={profile.account_type} label={t.profile.types[profile.account_type]} />}
              {Boolean(followsMeRes.data) && <span className="chip bg-paper text-muted">{t.profile.followsYou}</span>}
            </div>
          </div>
          {onAir && blockState === "none" && (
            <Link href={`/direct/${onAir.post_id}`} className="press mt-3 flex items-center gap-3 rounded-2xl bg-[#e0245e] px-4 py-3 text-white">
              <LivePill lang={lang} className="!bg-white !text-[#e0245e] [&>span]:!bg-[#e0245e]" />
              <span className="min-w-0 flex-1 truncate text-[15px] font-bold">{lang === "fr" ? "En ce moment" : "Right now"}</span>
              <span className="flex-none text-[14px] font-bold">{lang === "fr" ? "Regarder" : "Watch"}</span>
            </Link>
          )}
          {suspended && <p className="mt-3 rounded-xl border border-orange/30 bg-orange-soft px-3 py-2 text-[14px] font-medium text-orange">{t.profile.suspended}</p>}
          {profile.bio && <p className="mt-3 whitespace-pre-wrap text-[15px] leading-snug">{profile.bio}</p>}

          {officials.map((o) => (
            <Link key={o.id} data-tour="profile-office" href={`/elus/${o.id}`} className="mt-3 flex items-center gap-3 rounded-2xl border border-green/30 bg-green-soft px-4 py-3 hover:opacity-90">
              <I.landmark className="h-5 w-5 flex-none text-green-deep" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold text-green-deep">{officialTitle(o.title, lang) ?? t.officials.mandates[o.mandate]}</span>
                <span className="block text-[13px] text-muted">{o.profile_id === profile.id ? t.profile.officialPage : lang === "fr" ? "Titulaire de la fonction" : "Holder of this office"} · {t.officials.interpellations}, {t.officials.promises.toLowerCase()}, {t.officials.permanences.toLowerCase()}</span>
              </span>
              <span className="text-[13px] font-semibold text-green-deep">{t.profile.interpellate} →</span>
            </Link>
          ))}

          {terms.length > 0 && (
            <div className="mt-3 rounded-2xl border border-line px-4 py-3" data-tour="office-archives">
              <p className="flex items-center gap-2 text-[14px] font-semibold"><I.clock className="h-4 w-4 text-muted" />{lang === "fr" ? "Mandats précédents" : "Previous terms"}</p>
              <ul className="mt-1.5">
                {terms.map((tm) => (
                  <li key={tm.id}>
                    <Link href={`/u/${profile.handle}/archives/${tm.id}`} className="flex items-center justify-between gap-3 py-1.5 text-[14px] hover:underline">
                      <span className="min-w-0 truncate">{tm.holder_name} · {termYears(tm, lang)}</span>
                      <span className="flex-none text-muted">{tm.posts_count} {plural(tm.posts_count, lang, lang === "fr" ? "publication" : "post", lang === "fr" ? "publications" : "posts")} →</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-muted">
            {city && <span className="inline-flex items-center gap-1"><I.pin className="h-4 w-4" />{city}</span>}
            {profile.website && (
              <a href={profile.website.startsWith("http") ? profile.website : `https://${profile.website}`} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-green-deep hover:underline">
                <I.globe className="h-4 w-4" />{profile.website.replace(/^https?:\/\//, "")}
              </a>
            )}
            <span className="inline-flex items-center gap-1"><I.calendar className="h-4 w-4" />{t.profile.joined} {new Date(profile.created_at).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { month: "long", year: "numeric" })}</span>
          </div>
          <div className="mb-3 mt-3 flex gap-5 text-[14px]">
            <span><b>{formatCount(profile.following_count, lang)}</b> <span className="text-muted">{plural(profile.following_count, lang, lang === "fr" ? "abonnement" : "following", t.profile.followingCount)}</span></span>
            <span><b>{formatCount(profile.followers_count, lang)}</b> <span className="text-muted">{plural(profile.followers_count, lang, lang === "fr" ? "abonné" : "follower", t.profile.followers)}</span></span>
          </div>
        </div>
      </div>
      <Tabs label={lang === "fr" ? "Profil" : "Profile"} className="sub-bar bar border-b border-line" items={tabs.map((x) => ({ href: x.key === "posts" ? `/u/${profile.handle}` : `/u/${profile.handle}?tab=${x.key}`, label: x.label, on: tab === x.key }))} />

      {blockedMe ? (
        <div className="px-4 py-10 text-center">
          <p className="font-display text-[22px] font-bold">{lang === "fr" ? `Vous êtes bloqué` : "You're blocked"}</p>
          <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted">
            {lang === "fr" ? `Vous ne pouvez pas suivre @${profile.handle}, lui écrire, ni voir ses publications ou y répondre.` : `You can't follow @${profile.handle}, message them, or see and reply to their posts.`}
          </p>
        </div>
      ) : iBlocked ? (
        <div className="px-4 py-10 text-center">
          <p className="font-display text-[22px] font-bold">{lang === "fr" ? `Vous avez bloqué @${profile.handle}` : `You blocked @${profile.handle}`}</p>
          <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted">
            {lang === "fr" ? "Ce compte ne peut plus vous suivre, vous écrire, vous mentionner ni voir vos publications. Débloquez-le depuis le menu ⋯ pour voir les siennes." : "This account can no longer follow you, message you, mention you or see your posts. Unblock it from the ⋯ menu to see theirs."}
          </p>
        </div>
      ) : locked ? (
        <div className="px-4 py-10 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-paper text-ink"><I.lock className="h-6 w-6" /></span>
          <p className="mt-4 font-display text-[22px] font-bold">{lang === "fr" ? "Ces publications sont protégées" : "These posts are protected"}</p>
          <p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-muted">
            {askedRes.data
              ? lang === "fr" ? `Votre demande est envoyée. Vous verrez ses publications dès que @${profile.handle} l'aura acceptée.` : `Your request is sent. You'll see their posts as soon as @${profile.handle} accepts it.`
              : lang === "fr" ? `Seuls les abonnés acceptés par @${profile.handle} voient ses publications. Touchez « Suivre » pour faire une demande.` : `Only followers @${profile.handle} has accepted can see their posts. Tap “Follow” to send a request.`}
          </p>
        </div>
      ) : (
      <Feed
        key={tab}
        initial={posts}
        viewerId={viewer?.id ?? null}
        lang={lang}
        lowData={viewer?.low_data}
        isModerator={Boolean(viewer?.is_moderator || viewer?.is_admin)}
        showPinned={tab === "posts"}
        loadMore={loadProfile.bind(null, profile.id, tab)}
        empty={lang === "fr" ? "Rien à afficher ici pour l'instant." : "Nothing to show here yet."}
      />
      )}
    </>
  );
}

