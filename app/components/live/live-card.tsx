import Link from "next/link";
import type { FeedPost, LiveInfo } from "@/lib/types";
import { Avatar } from "../ui/avatar";
import { I } from "../ui/icons";

type Lang = "fr" | "en";

const n = (x: number, lang: Lang) => x.toLocaleString(lang === "fr" ? "fr-FR" : "en-US");

/** "42 min" or "1 h 05", from a live's start to its end. */
export function liveLength(l: Pick<LiveInfo, "started_at" | "ended_at">) {
  const s = Math.max(0, Math.round(((l.ended_at ? Date.parse(l.ended_at) : Date.now()) - Date.parse(l.started_at)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, "0")}` : `${Math.max(m, 1)} min`;
}

/** The red "EN DIRECT" pill, used on cards, avatars and the room. */
export function LivePill({ lang, className = "" }: { lang: Lang; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#e0245e] px-2 py-0.5 text-[12px] font-extrabold uppercase tracking-wide text-white ${className}`}>
      <span aria-hidden="true" className="live-dot h-1.5 w-1.5 rounded-full bg-white" />
      {lang === "fr" ? "En direct" : "Live"}
    </span>
  );
}

/**
 * Inside a post that announces a live. On air: a tall dark card that opens the room. Ended: a
 * small line saying how long it lasted and how many people watched at most.
 */
export function LiveCard({ post, lang }: { post: Pick<FeedPost, "id" | "author"> & { live: LiveInfo }; lang: Lang }) {
  const l = post.live;
  const fr = lang === "fr";
  if (l.status !== "live") {
    return (
      <div className="mt-3 flex items-center gap-2.5 rounded-2xl border border-line px-3 py-2.5 text-[14px] text-muted">
        <I.video className="h-5 w-5 flex-none" />
        <span>
          {fr ? "Direct terminé" : "Live ended"} · {liveLength(l)}
          {l.viewers_peak > 0 && <> · {fr ? `jusqu'à ${n(l.viewers_peak, lang)} spectateur${l.viewers_peak > 1 ? "s" : ""}` : `up to ${n(l.viewers_peak, lang)} viewer${l.viewers_peak === 1 ? "" : "s"}`}</>}
        </span>
      </div>
    );
  }
  return (
    <Link href={`/direct/${post.id}`} className="press relative mt-3 flex aspect-[4/5] max-h-[460px] w-full flex-col items-center justify-center overflow-hidden rounded-2xl bg-[#0b0f0d] text-white" aria-label={fr ? `Regarder le direct de ${post.author.display_name}` : `Watch ${post.author.display_name}'s live`}>
      {post.author.avatar_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={post.author.avatar_url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-40 blur-2xl" />
      )}
      <div className="absolute left-3 top-3 flex items-center gap-2">
        <LivePill lang={lang} />
        <span className="inline-flex items-center gap-1 rounded-md bg-black/50 px-2 py-0.5 text-[12px] font-bold">
          <I.eye className="h-3.5 w-3.5" /> {n(l.viewers_now, lang)}
        </span>
      </div>
      <span className="relative rounded-full ring-4 ring-[#e0245e] ring-offset-4 ring-offset-transparent">
        <Avatar src={post.author.avatar_url} name={post.author.display_name} size={84} />
      </span>
      <span className="relative mt-5 rounded-full bg-white px-5 py-2 text-[15px] font-bold text-black">{fr ? "Regarder" : "Watch"}</span>
    </Link>
  );
}
