import Link from "next/link";
import { fetchLivesNow, fetchRecentLives } from "@/lib/data/lives";
import { livesConfigured } from "@/lib/live";
import { allowed, getSettings } from "@/lib/settings";
import { createClient, getViewerPrivate } from "@/lib/supabase/server";
import { isTeen } from "@/lib/age";
import type { FeedPost, LiveInfo, Profile } from "@/lib/types";
import { Avatar } from "../ui/avatar";
import { AutoRefresh } from "./auto-refresh";
import { I } from "../ui/icons";
import { LivePill, liveLength } from "./live-card";
import { orNull } from "@/lib/must-read";

type Lang = "fr" | "en";
const n = (x: number, lang: Lang) => x.toLocaleString(lang === "fr" ? "fr-FR" : "en-US");

/** One live as a tile of the Live tab: who, what about, how many are watching. */
function Tile({ p, lang, className = "" }: { p: FeedPost & { live: LiveInfo }; lang: Lang; className?: string }) {
  const on = p.live.status === "live";
  const fr = lang === "fr";
  return (
    <li className={className}>
      <Link href={on ? `/direct/${p.id}` : `/p/${p.id}`} className="press relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-2xl bg-[#0b0f0d] p-2.5 text-white">
        {p.author.avatar_url && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.author.avatar_url} alt="" aria-hidden="true" className={`absolute inset-0 h-full w-full scale-125 object-cover blur-xl ${on ? "opacity-50" : "opacity-25 grayscale"}`} />
        )}
        <div className="relative flex items-center gap-1.5">
          {on ? <LivePill lang={lang} /> : <span className="rounded-md bg-black/50 px-2 py-0.5 text-[12px] font-bold">{liveLength(p.live)}</span>}
          <span className="inline-flex items-center gap-1 rounded-md bg-black/50 px-1.5 py-0.5 text-[12px] font-bold">
            <I.eye className="h-3.5 w-3.5" /> {n(on ? p.live.viewers_now : p.live.viewers_peak, lang)}
          </span>
        </div>
        <span className="relative self-center">
          <Avatar src={p.author.avatar_url} name={p.author.display_name} size={64} />
        </span>
        <div className="relative min-w-0">
          <p className="truncate text-[14px] font-bold">{p.author.display_name}</p>
          <p className="line-clamp-2 text-[13px] leading-snug text-white/85">{p.text || (fr ? "En direct sur POLITIQUE" : "Live on POLITIQUE")}</p>
        </div>
      </Link>
    </li>
  );
}

/** The "Passer en direct" button, shown only when going live is possible for this member. */
export async function GoLiveButton({ viewer, lang, className = "" }: { viewer: Profile | null; lang: Lang; className?: string }) {
  if (!viewer || !livesConfigured() || isTeen(await getViewerPrivate())) return null;
  const s = await getSettings();
  const staff = Boolean(viewer.is_admin || viewer.is_owner);
  if (!allowed(s, "lives", staff) || !allowed(s, "posting", staff)) return null;
  return (
    <Link href="/direct/nouveau" className={`btn-primary h-11 gap-2 px-5 ${className}`}>
      <I.video className="h-5 w-5" /> {lang === "fr" ? "Passer en direct" : "Go live"}
    </Link>
  );
}

/** The Live tab: lives on air (or the ones that just ended), as a grid of tiles. */
export async function LivesList({ viewer, lang, which }: { viewer: Profile | null; lang: Lang; which: "now" | "recent" }) {
  const fr = lang === "fr";
  const supabase = await createClient();
  // Every live on air (up to 100), not only a first screenful.
  const list = (which === "now" ? await fetchLivesNow(supabase, viewer?.id ?? null, 100) : await fetchRecentLives(supabase, viewer?.id ?? null)).filter((p): p is FeedPost & { live: LiveInfo } => Boolean(p.live));
  return (
    <section className="px-3 pb-28 pt-3">
      {which === "now" && <AutoRefresh />}
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <p className="text-[14px] text-muted">
          {which === "now"
            ? list.length
              ? fr ? `${list.length} direct${list.length > 1 ? "s" : ""} en ce moment` : `${list.length} live${list.length > 1 ? "s" : ""} right now`
              : fr ? "Personne n'est en direct pour l'instant." : "Nobody is live right now."
            : fr ? "Les directs de ces derniers jours." : "Recent lives."}
        </p>
        <GoLiveButton viewer={viewer} lang={lang} className="!h-10 flex-none !px-4 text-[14px]" />
      </div>
      {list.length > 0 ? (
        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {list.map((p) => <Tile key={p.id} p={p} lang={lang} />)}
        </ul>
      ) : (
        <div className="mx-auto mt-10 flex max-w-xs flex-col items-center text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green-soft text-green-deep"><I.video className="h-8 w-8" /></span>
          <p className="mt-4 text-[15px] text-muted">
            {which === "now"
              ? fr ? "Quand un compte que vous suivez passe en direct, vous recevez une notification et le direct s'affiche ici." : "When an account you follow goes live, you get a notification and the live shows here."
              : fr ? "Aucun direct terminé récemment." : "No recent lives."}
          </p>
        </div>
      )}
    </section>
  );
}

const fold = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Lives on air as a strip that scrolls sideways, for Explorer and the search results. With `q`,
 * only the lives whose title or streamer matches. Shows nothing when there is none.
 */
export async function LiveRail({ viewer, lang, q }: { viewer: Profile | null; lang: Lang; q?: string }) {
  const fr = lang === "fr";
  const supabase = await createClient();
  const words = fold(q ?? "").replace(/^[@#]/, "").split(/\s+/).filter(Boolean);
  // An extra on someone else's page: when it cannot be read, that page goes on without it.
  const list = ((await orNull(fetchLivesNow(supabase, viewer?.id ?? null, 12))) ?? [])
    .filter((p): p is FeedPost & { live: LiveInfo } => Boolean(p.live))
    .filter((p) => {
      if (!words.length) return true;
      const hay = fold(`${p.text} ${p.author.display_name} ${p.author.handle}`);
      return words.every((w) => hay.includes(w));
    });
  if (!list.length) return null;
  return (
    <section className="border-b border-line pb-3" aria-labelledby="live-rail">
      <div className="flex items-baseline justify-between px-4 pt-3">
        <h2 id="live-rail" className="font-display text-[19px] font-bold">{fr ? "En direct" : "Live now"}</h2>
        <Link href="/direct" className="text-action text-[14px]">{fr ? "Tout voir" : "See all"}</Link>
      </div>
      {/* Sideways scrolling belongs to the strip here, not to a page swipe. */}
      <ul data-no-swipe className="mt-2 flex gap-2.5 overflow-x-auto overscroll-x-contain px-4 [scrollbar-width:none]">
        {list.map((p) => <Tile key={p.id} p={p} lang={lang} className="w-[156px] flex-none" />)}
      </ul>
    </section>
  );
}
