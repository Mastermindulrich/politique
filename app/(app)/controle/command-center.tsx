"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Avatar } from "@/app/components/ui/avatar";
import { useConfirm } from "@/app/components/ui/sheet";
import { moderate } from "@/lib/actions";
import { commandCenterSnapshot, type Activity, type ActivityKind, type Dashboard } from "@/lib/command-center";
import { timeAgo } from "@/lib/i18n";

type Lang = "fr" | "en";
const POLL_MS = 5000;
const tr = (lang: Lang, fr: string, en: string) => (lang === "fr" ? fr : en);
const locale = (lang: Lang) => (lang === "fr" ? "fr-FR" : "en-GB");
const fmt = (n: number, lang: Lang) => Math.round(Number(n) || 0).toLocaleString(locale(lang));

// ---------------------------------------------------------------------------------------------
// Rolling numbers: every digit is a 0-9 strip that slides to its value, like an odometer.
// ---------------------------------------------------------------------------------------------
function Digit({ d }: { d: number }) {
  // Mounts at 0, then rolls to its digit: new counters (and new digits) roll in too.
  const [cur, setCur] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setCur(d));
    return () => cancelAnimationFrame(id);
  }, [d]);
  return (
    <span className="odo-digit" aria-hidden="true">
      <span className="odo-strip" style={{ transform: `translateY(-${cur * 10}%)` }}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <span key={n}>{n}</span>)}
      </span>
    </span>
  );
}

export function Roll({ text, className = "" }: { text: string; className?: string }) {
  const chars = [...text];
  return (
    <span className={`odo ${className}`} role="text" aria-label={text}>
      {/* Keyed from the right, so units stay units when the number gains a digit. */}
      {chars.map((ch, i) => (/\d/.test(ch) ? <Digit key={chars.length - i} d={Number(ch)} /> : <span key={`s${chars.length - i}`} aria-hidden="true">{ch}</span>))}
    </span>
  );
}

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${26 - (v / max) * 24}`).join(" ");
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="h-7 w-full text-green" aria-hidden="true">
      <polyline points={`0,28 ${pts} 100,28`} fill="currentColor" opacity="0.10" stroke="none" />
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

type TileProps = { label: string; value: number | string; lang: Lang; sub?: string; spark?: number[]; alert?: boolean; href?: string; big?: boolean };

function Tile({ label, value, lang, sub, spark, alert, href, big }: TileProps) {
  const text = typeof value === "number" ? fmt(value, lang) : value;
  const prev = useRef(text);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (prev.current !== text) setBump((b) => b + 1);
    prev.current = text;
  }, [text]);
  const body = (
    <>
      <span className="block text-[12.5px] font-medium text-muted">{label}</span>
      <Roll text={text} className={`mt-2 font-display font-bold tracking-tight ${big ? "text-[34px]" : "text-[24px] sm:text-[26px]"}`} />
      {sub && <span className="mt-1.5 block text-[12.5px] text-muted">{sub}</span>}
      {spark && <span className="mt-2 block"><Spark values={spark} /></span>}
    </>
  );
  const cls = `block rounded-2xl border p-3.5 transition-colors sm:p-4 ${alert ? "border-orange/40 bg-orange-soft" : "border-line bg-card"} ${bump ? "tile-bump" : ""}`;
  return href ? (
    <Link key={bump} href={href} className={`${cls} hover:bg-paper`}>{body}</Link>
  ) : (
    <div key={bump} className={cls}>{body}</div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="px-4 pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="font-display text-[17px] font-bold">{title}</h2>
        {note && <p className="text-[12.5px] text-muted">{note}</p>}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">{children}</div>
    </section>
  );
}

// 14-day small multiples: one measure per chart, one hue, hover shows the day and the value.
function Trend({ title, values, days, lang }: { title: string; values: number[]; days: string[]; lang: Lang }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...values);
  const total = values.reduce((a, b) => a + b, 0);
  const i = hover ?? values.length - 1;
  const day = days[i] ? new Date(days[i]).toLocaleDateString(locale(lang), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "";
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        <span className="text-[12px] text-muted">{fmt(total, lang)} · 14 {tr(lang, "j", "d")}</span>
      </div>
      <p className="mt-1 text-[12px] text-muted" aria-live="polite">
        <span className="font-semibold text-ink">{fmt(values[i] ?? 0, lang)}</span> · {day}
      </p>
      <div className="mt-2 flex h-20 items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
        {values.map((v, k) => (
          <button
            type="button"
            key={k}
            className="group flex h-full flex-1 items-end"
            onMouseEnter={() => setHover(k)}
            onFocus={() => setHover(k)}
            onClick={() => setHover(k)}
            aria-label={`${days[k]}: ${v}`}
          >
            <span className={`block w-full rounded-t-[4px] transition-[height] duration-700 ${k === i ? "bg-green" : "bg-green/45 group-hover:bg-green/70"}`} style={{ height: `${Math.max(v ? 4 : 1, (v / max) * 100)}%` }} />
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Live feed
// ---------------------------------------------------------------------------------------------
const FILTERS = {
  all: null,
  people: ["signup", "follow"],
  content: ["post", "reply", "quote", "interpellation", "proposition"],
  reactions: ["like", "repost"],
  safety: ["report", "verification", "moderation", "admin"],
} as const satisfies Record<string, readonly ActivityKind[] | null>;
type FilterKey = keyof typeof FILTERS;

const keyOf = (a: Activity) => `${a.kind}:${a.ref_id}:${a.actor_id}:${a.at}`;

function sentence(a: Activity, lang: Lang): React.ReactNode {
  const who = <span className="font-semibold">{a.actor_name ?? tr(lang, "Quelqu'un", "Someone")}</span>;
  const target = a.target_handle ? <Link href={`/u/${a.target_handle}`} className="font-medium hover:underline">@{a.target_handle}</Link> : null;
  const fr = lang === "fr";
  switch (a.kind) {
    case "signup": return <>{who} {fr ? "a rejoint POLITIQUE" : "joined POLITIQUE"}</>;
    case "post": return <>{who} {fr ? "a publié" : "posted"}</>;
    case "reply": return <>{who} {fr ? "a répondu" : "replied"}</>;
    case "quote": return <>{who} {fr ? "a cité une publication" : "quoted a post"}</>;
    case "like": return <>{who} {fr ? "a aimé une publication de" : "liked a post by"} {target}</>;
    case "repost": return <>{who} {fr ? "a partagé une publication de" : "reposted"} {target}</>;
    case "follow": return <>{who} {fr ? "suit maintenant" : "now follows"} {target}</>;
    case "report": return <>{who} {fr ? "a fait un signalement" : "filed a report"}{target && <> · {target}</>}</>;
    case "verification": return <>{who} {fr ? "demande la certification" : "requested verification"}</>;
    case "interpellation": return <>{who} {fr ? "a interpellé un élu" : "questioned an official"}</>;
    case "proposition": return <>{who} {fr ? "a proposé une idée à sa commune" : "proposed an idea"}</>;
    case "moderation": return <>{who} · {fr ? "modération" : "moderation"} ({a.snippet?.replace(/_/g, " ")}){target && <> · {target}</>}</>;
    case "admin": return <>{who} · {a.snippet?.replace(/_/g, " ")}{target && <> · {target}</>}</>;
  }
}

function linkOf(a: Activity): string | null {
  switch (a.kind) {
    case "post": case "reply": case "quote": case "like": case "repost": return a.ref_id ? `/p/${a.ref_id}` : null;
    case "interpellation": return a.ref_id ? `/interpellations/${a.ref_id}` : null;
    case "proposition": return "/idees";
    case "report": return "/admin?onglet=signalements";
    case "verification": return "/admin?onglet=verifications";
    case "signup": case "follow": return a.actor_handle ? `/u/${a.actor_handle}` : null;
    default: return null;
  }
}

const KIND_DOT: Record<ActivityKind, string> = {
  signup: "bg-green", follow: "bg-green", post: "bg-ink", reply: "bg-ink", quote: "bg-ink", interpellation: "bg-ink", proposition: "bg-ink",
  like: "bg-muted", repost: "bg-muted", report: "bg-orange", verification: "bg-orange", moderation: "bg-orange", admin: "bg-orange",
};

function FeedItem({ a, lang, fresh, ownerId, now }: { a: Activity; lang: Lang; fresh: boolean; ownerId: string; now: number }) {
  const href = linkOf(a);
  const ask = useConfirm();
  const [pending, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const isPost = a.kind === "post" || a.kind === "reply" || a.kind === "quote";
  const canSanction = a.actor_id && a.actor_id !== ownerId && a.kind !== "moderation" && a.kind !== "admin";

  const act = async (action: "hide_post" | "suspend") => {
    const ok = await ask({
      title: action === "hide_post" ? tr(lang, "Masquer cette publication ?", "Hide this post?") : tr(lang, `Suspendre ${a.actor_name ?? ""} 7 jours ?`, `Suspend ${a.actor_name ?? ""} for 7 days?`),
      body: action === "hide_post" ? tr(lang, "Elle disparaît du fil pour tout le monde. Vous pourrez la rétablir depuis la modération.", "It disappears from every feed. You can restore it from moderation.") : tr(lang, "La personne ne pourra plus publier ni écrire pendant 7 jours.", "They can't post or write for 7 days."),
      confirm: action === "hide_post" ? tr(lang, "Masquer", "Hide") : tr(lang, "Suspendre", "Suspend"),
      cancel: tr(lang, "Annuler", "Cancel"),
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const r = await moderate(action === "hide_post" ? { postId: a.ref_id ?? undefined, userId: a.actor_id ?? undefined, action } : { userId: a.actor_id ?? undefined, action, reason: tr(lang, "Depuis le centre de commande", "From the command center") });
      setDone(r.ok ? (action === "hide_post" ? tr(lang, "Masquée", "Hidden") : tr(lang, "Suspendu 7 j", "Suspended 7 d")) : tr(lang, "Échec", "Failed"));
      setOpen(false);
    });
  };

  return (
    <li className={`relative flex gap-3 border-b border-line px-4 py-3 ${fresh ? "feed-new" : ""}`}>
      <div className="relative h-9 w-9 flex-none self-start">
        <Avatar src={a.actor_avatar} name={a.actor_name ?? "?"} size={36} />
        <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card ${KIND_DOT[a.kind]}`} aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] leading-snug">{sentence(a, lang)}</p>
        {a.snippet && a.kind !== "moderation" && a.kind !== "admin" && (
          <p className="mt-0.5 line-clamp-2 text-[13px] text-muted">{a.kind === "report" || a.kind === "verification" ? a.snippet.replace(/_/g, " ") : a.snippet}</p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
          <time dateTime={a.at}>{timeAgo(a.at, lang, now)}</time>
          {href && <Link href={href} className="font-semibold text-green-deep hover:underline">{tr(lang, "Ouvrir", "Open")}</Link>}
          {done && <span className="font-semibold text-orange">{done}</span>}
        </p>
      </div>
      {(isPost || canSanction) && !done && (
        <div className="relative flex-none">
          <button type="button" className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-paper hover:text-ink" aria-label={tr(lang, "Actions", "Actions")} aria-expanded={open} onClick={() => setOpen((o) => !o)} disabled={pending}>
            <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
          </button>
          {open && (
            <div className="absolute right-0 top-9 z-20 w-56 overflow-hidden rounded-xl border border-line bg-card py-1 shadow-lg">
              {isPost && <button type="button" className="block w-full px-3 py-2.5 text-left text-[14px] hover:bg-paper" onClick={() => void act("hide_post")}>{tr(lang, "Masquer la publication", "Hide the post")}</button>}
              {canSanction && <button type="button" className="block w-full px-3 py-2.5 text-left text-[14px] text-orange hover:bg-paper" onClick={() => void act("suspend")}>{tr(lang, "Suspendre 7 jours", "Suspend for 7 days")}</button>}
              {a.actor_handle && <Link href={`/controle?onglet=membres&q=${encodeURIComponent(a.actor_handle)}`} className="block px-3 py-2.5 text-[14px] hover:bg-paper">{tr(lang, "Gérer le compte", "Manage account")}</Link>}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------
export function CommandCenter({ initial, activity: firstActivity, lang, ownerId, queue }: { initial: Dashboard; activity: Activity[]; lang: Lang; ownerId: string; queue: React.ReactNode }) {
  const [d, setD] = useState(initial);
  const [feed, setFeed] = useState(firstActivity);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<FilterKey>("all");
  const [paused, setPaused] = useState(false);
  const [view, setView] = useState<"metrics" | "feed">("metrics");
  const [stale, setStale] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const last = useRef(initial.at);
  const busy = useRef(false);

  const tick = useCallback(async () => {
    if (busy.current || document.visibilityState !== "visible") return;
    busy.current = true;
    try {
      const r = await commandCenterSnapshot(last.current);
      if (!r.ok) return setStale(true);
      setStale(false);
      last.current = r.dashboard.at;
      setD(r.dashboard);
      if (r.activity.length) {
        setFeed((old) => {
          const seen = new Set(old.map(keyOf));
          const add = r.activity.filter((x) => !seen.has(keyOf(x)));
          if (!add.length) return old;
          setFresh(new Set(add.map(keyOf)));
          return [...add, ...old].slice(0, 300);
        });
      }
    } catch {
      setStale(true);
    } finally {
      busy.current = false;
      setNow(Date.now());
    }
  }, []);

  useEffect(() => {
    if (paused) return;
    const id = window.setInterval(() => void tick(), POLL_MS);
    const onVis = () => document.visibilityState === "visible" && void tick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [paused, tick]);

  const s = d.series ?? [];
  const col = (k: "signups" | "posts" | "messages" | "calls" | "active") => s.map((x) => Number(x[k]) || 0);
  const days = s.map((x) => x.day);
  const shown = useMemo(() => {
    const kinds = FILTERS[filter] as readonly ActivityKind[] | null;
    return kinds ? feed.filter((a) => kinds.includes(a.kind)) : feed;
  }, [feed, filter]);

  const p = d.people, c = d.content, m = d.moderation, msg = d.messages, call = d.calls, push = d.push, off = d.offices;
  const answerRate = call.last_7d ? Math.round((call.answered_7d / call.last_7d) * 100) : 0;
  const avg = Number(call.avg_s_7d) || 0;
  const avgText = `${Math.floor(avg / 60)}:${String(Math.round(avg % 60)).padStart(2, "0")}`;
  const plus = (n: number) => `+${fmt(n, lang)} ${tr(lang, "en 24 h", "in 24 h")}`;
  const updated = new Date(d.at).toLocaleTimeString(locale(lang), { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div className="pb-10">
      {/* Hero: the pulse of the site right now */}
      <section className="mx-4 mt-4 overflow-hidden rounded-3xl bg-ink p-5 text-bg sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-[13px] font-semibold">
            <span className={paused || stale ? "inline-block h-2 w-2 rounded-full bg-orange" : "live-dot"} aria-hidden="true" />
            {paused ? tr(lang, "En pause", "Paused") : stale ? tr(lang, "Connexion interrompue, nouvel essai…", "Connection lost, retrying…") : tr(lang, "En direct", "Live")}
            <span className="font-normal opacity-60">· {tr(lang, "mis à jour à", "updated at")} {updated}</span>
          </p>
          <button type="button" className="rounded-full border border-bg/25 px-3 py-1 text-[12.5px] font-semibold hover:bg-bg/10" onClick={() => setPaused((x) => !x)}>
            {paused ? tr(lang, "Reprendre", "Resume") : tr(lang, "Pause", "Pause")}
          </button>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
          {[
            [tr(lang, "En ligne maintenant", "Online now"), p.online],
            [tr(lang, "Actifs aujourd'hui", "Active today"), p.dau],
            [tr(lang, "Membres", "Members"), p.members],
            [tr(lang, "Messages (24 h)", "Messages (24 h)"), msg.last_24h],
          ].map(([label, v]) => (
            <div key={String(label)}>
              <Roll text={fmt(Number(v), lang)} className="font-display text-[40px] font-bold tracking-tight sm:text-[46px]" />
              <p className="mt-1.5 text-[13px] opacity-70">{label}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Phones: numbers or live activity, one at a time; wide screens show both side by side. */}
      <div className="mx-4 mt-4 grid grid-cols-2 rounded-full bg-paper p-1 lg:hidden" role="tablist">
        {(["metrics", "feed"] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} className={`rounded-full py-2 text-[14px] font-semibold ${view === k ? "bg-card text-ink shadow-sm" : "text-muted"}`}>
            {k === "metrics" ? tr(lang, "Chiffres", "Numbers") : tr(lang, "Activité en direct", "Live activity")}
          </button>
        ))}
      </div>

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className={`min-w-0 ${view === "feed" ? "hidden lg:block" : ""}`}>
          <Section title={tr(lang, "Audience", "Audience")}>
            <Tile lang={lang} label={tr(lang, "Actifs 24 h (DAU)", "Daily active (DAU)")} value={p.dau} spark={col("active")} />
            <Tile lang={lang} label={tr(lang, "Actifs 7 jours (WAU)", "Weekly active (WAU)")} value={p.wau} sub={p.mau ? `${Math.round((p.dau / p.mau) * 100)} % ${tr(lang, "DAU/MAU", "DAU/MAU")}` : undefined} />
            <Tile lang={lang} label={tr(lang, "Actifs 30 jours (MAU)", "Monthly active (MAU)")} value={p.mau} />
            <Tile lang={lang} label={tr(lang, "Inscriptions (24 h)", "Sign-ups (24 h)")} value={p.new_24h} sub={`${fmt(p.new_7d, lang)} ${tr(lang, "en 7 j", "in 7 d")} · ${fmt(p.new_30d, lang)} ${tr(lang, "en 30 j", "in 30 d")}`} spark={col("signups")} href="/controle?onglet=membres" />
            <Tile lang={lang} label={tr(lang, "Sur l'app mobile aujourd'hui", "On the mobile app today")} value={p.app_today} />
            <Tile lang={lang} label={tr(lang, "Codes de connexion envoyés (24 h)", "Login codes sent (24 h)")} value={p.codes_24h} />
            <Tile lang={lang} label={tr(lang, "Comptes certifiés", "Verified accounts")} value={p.verified} />
            <Tile lang={lang} label={tr(lang, "Équipe", "Staff")} value={p.staff} href="/controle?onglet=membres&filtre=staff" />
          </Section>

          <Section title={tr(lang, "Contenu et interactions", "Content and interactions")}>
            <Tile lang={lang} label={tr(lang, "Publications", "Posts")} value={c.posts} sub={plus(c.posts_24h)} spark={col("posts")} />
            <Tile lang={lang} label={tr(lang, "Réponses", "Replies")} value={c.replies} sub={plus(c.replies_24h)} />
            <Tile lang={lang} label={tr(lang, "J'aime", "Likes")} value={c.likes} sub={plus(c.likes_24h)} />
            <Tile lang={lang} label={tr(lang, "Partages", "Reposts")} value={c.reposts} sub={plus(c.reposts_24h)} />
            <Tile lang={lang} label={tr(lang, "Abonnements", "Follows")} value={c.follows} sub={plus(c.follows_24h)} />
            <Tile lang={lang} label={tr(lang, "Interpellations", "Questions to officials")} value={c.interpellations} sub={plus(c.interpellations_24h)} />
            <Tile lang={lang} label={tr(lang, "Idées et signalements citoyens", "Citizen ideas and reports")} value={c.propositions} sub={plus(c.propositions_24h)} />
            <Tile lang={lang} label={tr(lang, "Votes au baromètre (7 j)", "Barometer votes (7 d)")} value={c.barometer_7d} />
          </Section>

          <Section title={tr(lang, "Messages privés", "Direct messages")} note={tr(lang, "Totaux uniquement : jamais de contenu, jamais qui écrit à qui.", "Totals only: never content, never who writes to whom.")}>
            <Tile lang={lang} label={tr(lang, "Messages (24 h)", "Messages (24 h)")} value={msg.last_24h} sub={`${fmt(msg.last_7d, lang)} ${tr(lang, "en 7 j", "in 7 d")}`} spark={col("messages")} />
            <Tile lang={lang} label={tr(lang, "Messages au total", "Messages, all time")} value={msg.total} />
            <Tile lang={lang} label={tr(lang, "Conversations actives (24 h)", "Active conversations (24 h)")} value={msg.active_conv_24h} sub={`${fmt(msg.conversations, lang)} ${tr(lang, "au total", "in all")}`} />
            <Tile lang={lang} label={tr(lang, "Membres qui écrivent (24 h)", "Members writing (24 h)")} value={msg.senders_24h} />
            <Tile lang={lang} label={tr(lang, "Photos, vidéos, fichiers (24 h)", "Photos, videos, files (24 h)")} value={msg.media_24h} />
            <Tile lang={lang} label={tr(lang, "Réactions (24 h)", "Reactions (24 h)")} value={msg.reactions_24h} />
          </Section>

          <Section title={tr(lang, "Appels", "Calls")} note={tr(lang, "Volume et durée seulement, sans les personnes.", "Volume and length only, never the people.")}>
            <Tile lang={lang} label={tr(lang, "Appels en cours", "Calls in progress")} value={call.live} />
            <Tile lang={lang} label={tr(lang, "Appels (24 h)", "Calls (24 h)")} value={call.last_24h} sub={`${fmt(call.last_7d, lang)} ${tr(lang, "en 7 j", "in 7 d")}`} spark={col("calls")} />
            <Tile lang={lang} label={tr(lang, "Taux de réponse (7 j)", "Answer rate (7 d)")} value={`${answerRate} %`} sub={`${fmt(call.answered_7d, lang)} ${tr(lang, "décrochés", "answered")} · ${fmt(call.missed_7d, lang)} ${tr(lang, "manqués", "missed")}`} />
            <Tile lang={lang} label={tr(lang, "Durée moyenne (7 j)", "Average length (7 d)")} value={avgText} sub={`${fmt(call.minutes_7d, lang)} min ${tr(lang, "au total", "in all")}`} />
            <Tile lang={lang} label={tr(lang, "Vocal / vidéo (7 j)", "Voice / video (7 d)")} value={`${fmt(call.voice_7d, lang)} / ${fmt(call.video_7d, lang)}`} />
            <Tile lang={lang} label={tr(lang, "Échecs techniques (7 j)", "Technical failures (7 d)")} value={call.failed_7d} alert={call.failed_7d > 0 && call.failed_7d >= call.answered_7d} />
          </Section>

          <Section title={tr(lang, "Modération", "Moderation")}>
            <Tile lang={lang} label={tr(lang, "Signalements à traiter", "Reports to review")} value={m.open_reports} sub={plus(m.reports_24h)} alert={m.open_reports > 0} href="/admin?onglet=signalements" />
            <Tile lang={lang} label={tr(lang, "Certifications en attente", "Pending verifications")} value={m.pending_verifs} alert={m.pending_verifs > 0} href="/admin?onglet=verifications" />
            <Tile lang={lang} label={tr(lang, "Actions de modération (7 j)", "Moderation actions (7 d)")} value={m.actions_7d} href="/controle?onglet=journal" />
            <Tile lang={lang} label={tr(lang, "Publications masquées", "Hidden posts")} value={m.hidden_posts} />
            <Tile lang={lang} label={tr(lang, "Comptes suspendus", "Suspended accounts")} value={p.suspended} href="/controle?onglet=membres&filtre=suspended" />
          </Section>

          <Section title={tr(lang, "Élus et notifications", "Officials and notifications")}>
            <Tile lang={lang} label={tr(lang, "Comptes officiels", "Office accounts")} value={off.accounts} sub={`${fmt(off.total, lang)} ${tr(lang, "mandats dans l'annuaire", "mandates in the directory")}`} href="/admin?onglet=elus" />
            <Tile lang={lang} label={tr(lang, "Mandats revendiqués", "Claimed mandates")} value={off.claimed} />
            <Tile lang={lang} label={tr(lang, "Appareils avec notifications", "Devices with notifications")} value={push.devices} sub={`${fmt(push.members, lang)} ${tr(lang, "membres", "members")}`} />
            <Tile lang={lang} label="iPhone / Android / Web" value={`${fmt(push.ios, lang)} / ${fmt(push.android, lang)} / ${fmt(push.web, lang)}`} />
          </Section>

          <section className="px-4 pt-6">
            <h2 className="font-display text-[17px] font-bold">{tr(lang, "14 derniers jours", "Last 14 days")}</h2>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <Trend title={tr(lang, "Membres actifs", "Active members")} values={col("active")} days={days} lang={lang} />
              <Trend title={tr(lang, "Inscriptions", "Sign-ups")} values={col("signups")} days={days} lang={lang} />
              <Trend title={tr(lang, "Publications", "Posts")} values={col("posts")} days={days} lang={lang} />
              <Trend title={tr(lang, "Messages privés (nombre)", "Direct messages (count)")} values={col("messages")} days={days} lang={lang} />
            </div>
          </section>

          {queue}
        </div>

        {/* Live feed: a sticky column on wide screens */}
        <aside className={`mt-4 border-t border-line lg:sticky ${view === "metrics" ? "hidden lg:block" : ""} lg:top-0 lg:mt-0 lg:h-[100dvh] lg:overflow-y-auto lg:border-l lg:border-t-0`}>
          <div className="bar sticky top-0 z-10 border-b border-line px-4 pb-3 pt-4">
            <h2 className="flex items-center gap-2 font-display text-[17px] font-bold">
              <span className={paused ? "inline-block h-2 w-2 rounded-full bg-orange" : "live-dot"} aria-hidden="true" />
              {tr(lang, "Activité en direct", "Live activity")}
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">{tr(lang, "Tout ce qui se passe sur la partie publique du site. Les messages privés et les appels n'y figurent jamais.", "Everything happening on the public side of the site. Direct messages and calls never appear here.")}</p>
            <div className="mt-3 flex gap-1.5 overflow-x-auto">
              {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
                <button key={k} type="button" className={`pill flex-none ${filter === k ? "pill-on" : ""}`} onClick={() => setFilter(k)} aria-pressed={filter === k}>
                  {{ all: tr(lang, "Tout", "All"), people: tr(lang, "Membres", "People"), content: tr(lang, "Contenus", "Content"), reactions: tr(lang, "Réactions", "Reactions"), safety: tr(lang, "Sécurité", "Safety") }[k]}
                </button>
              ))}
            </div>
          </div>
          {shown.length === 0 ? (
            <p className="px-4 py-10 text-center text-[14px] text-muted">{tr(lang, "Rien pour l'instant. Les nouvelles actions apparaîtront ici en direct.", "Nothing yet. New actions will show up here live.")}</p>
          ) : (
            <ul aria-live="polite">
              {shown.slice(0, 150).map((a) => <FeedItem key={keyOf(a)} a={a} lang={lang} fresh={fresh.has(keyOf(a))} ownerId={ownerId} now={now} />)}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
