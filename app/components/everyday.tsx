import Link from "next/link";
import { communeById } from "@/lib/ci-geo";
import { ALERT_LABEL, LEVEL_LABEL, directionsHref, pharmacyName, telHref, type CommuneAlert, type Pharmacy } from "@/lib/everyday";
import { formatDate } from "@/lib/i18n";
import { I } from "./ui/icons";

type Lang = "fr" | "en";

const LEVEL_CLASS = {
  info: "border-line bg-card",
  vigilance: "border-orange/40 bg-orange/5",
  urgent: "border-red-500/50 bg-red-500/5",
} as const;

/** One commune alert: what, where, until when, and its source. */
export function AlertCard({ a, lang, compact = false }: { a: CommuneAlert; lang: Lang; compact?: boolean }) {
  const k = ALERT_LABEL[a.kind] ?? ALERT_LABEL.autre;
  const where = a.commune_id ? communeById.get(a.commune_id)?.name : lang === "fr" ? "Toute la Côte d'Ivoire" : "Whole country";
  return (
    <article className={`rounded-2xl border p-3.5 ${LEVEL_CLASS[a.level] ?? LEVEL_CLASS.info}`}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">
        <span aria-hidden="true" className="text-[15px]">{k.emoji}</span>
        <span>{k[lang]}</span>
        {a.level !== "info" && <span className={a.level === "urgent" ? "text-red-600 dark:text-red-400" : "text-orange"}>· {LEVEL_LABEL[a.level][lang]}</span>}
        <span className="normal-case tracking-normal">· {where}</span>
      </p>
      <h3 className="mt-1 text-[16px] font-bold leading-snug">{a.title}</h3>
      {!compact && a.body && <p className="mt-1 whitespace-pre-wrap text-[14px] leading-relaxed text-ink/90">{a.body}</p>}
      <p className="mt-1.5 text-[12px] text-muted">
        {formatDate(a.starts_at, lang, true)}
        {a.ends_at ? (lang === "fr" ? ` → ${formatDate(a.ends_at, lang, true)}` : ` → ${formatDate(a.ends_at, lang, true)}`) : ""}
        {a.source_url && (
          <>
            {" · "}
            <a href={a.source_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-green-deep hover:underline">{a.source_label || (lang === "fr" ? "Source" : "Source")} ↗</a>
          </>
        )}
      </p>
    </article>
  );
}

/** A square shortcut on the commune page. */
export function Tile({ href, icon, title, value, hint, tone = "green" }: { href: string; icon: keyof typeof I; title: string; value?: string; hint?: string; tone?: "green" | "orange" | "ink" }) {
  const Icon = I[icon];
  const c = tone === "orange" ? "bg-orange/10 text-orange" : tone === "ink" ? "bg-paper text-ink" : "bg-green/10 text-green-deep";
  return (
    <Link href={href} className="card tap press flex min-h-[112px] flex-col justify-between gap-2 p-3.5">
      <span className={`flex h-9 w-9 items-center justify-center rounded-full ${c}`}><Icon className="h-[18px] w-[18px]" /></span>
      <span className="min-w-0">
        <span className="block text-[14px] font-bold leading-tight">{title}</span>
        {value && <span className="mt-0.5 block break-words font-display text-[18px] font-bold leading-tight">{value}</span>}
        {hint && <span className="mt-0.5 block line-clamp-2 text-[12px] leading-snug text-muted">{hint}</span>}
      </span>
    </Link>
  );
}

export function PharmacyRow({ p, lang, showZone = true }: { p: Pharmacy; lang: Lang; showZone?: boolean }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      {/* The pharmacy cross. A filled round "+" read as a button people kept tapping, so it is drawn
          as the sign it stands for, with no shape that invites a tap. */}
      <span aria-hidden="true" className="flex h-10 w-7 flex-none items-center justify-center text-green-deep">
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor">
          <path d="M9.5 2h5a1 1 0 0 1 1 1v5.5H21a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5.5V21a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5.5H3a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1h5.5V3a1 1 0 0 1 1-1Z" />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold leading-snug">{pharmacyName(p.name)}</span>
        {(showZone || p.place || p.phone) && (
          <span className="block text-[13px] leading-snug text-muted">
            {[showZone ? pharmacyName(p.zone) : null, p.place].filter(Boolean).join(" · ")}
            {(showZone || p.place) && p.phone ? " · " : ""}
            {p.phone && <span className="tabular-nums">{p.phone}</span>}
          </span>
        )}
      </span>
      {/* Two round actions so the name keeps the width: directions (the lists give no address,
          the maps app finds the pharmacy by name and town) and call. */}
      <a
        href={directionsHref(p)}
        target="_blank"
        rel="noopener noreferrer"
        className="tap flex h-11 w-11 flex-none items-center justify-center rounded-full border border-line text-ink active:opacity-60"
        aria-label={`${lang === "fr" ? "Itinéraire vers" : "Directions to"} ${pharmacyName(p.name)}`}
        title={lang === "fr" ? "Itinéraire" : "Directions"}
      >
        <I.pin className="h-5 w-5" />
      </a>
      {p.phone && (
        <a href={telHref(p.phone)} className="tap flex h-11 w-11 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep active:opacity-60" aria-label={`${lang === "fr" ? "Appeler" : "Call"} ${pharmacyName(p.name)}, ${p.phone}`} title={lang === "fr" ? "Appeler" : "Call"}>
          <I.phone className="h-5 w-5" />
        </a>
      )}
    </li>
  );
}

export function SourceNote({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-4 text-[12px] leading-relaxed text-muted">{children}</p>;
}

export const fcfa = (n: number, lang: Lang) => `${n.toLocaleString(lang === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: 3 })} FCFA`;

/** Whether this member may publish alerts or offers (mirror of can_publish_service in 0015). */
export function canPublishService(v: { is_moderator: boolean; is_admin: boolean; is_owner?: boolean; verified: boolean; account_type: string } | null) {
  if (!v) return false;
  return v.is_moderator || v.is_admin || Boolean(v.is_owner) || (v.verified && ["institution", "elu", "media"].includes(v.account_type));
}
