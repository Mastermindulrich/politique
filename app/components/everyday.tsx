import Link from "next/link";
import { communeById, communes } from "@/lib/ci-geo";
import { ALERT_LABEL, LEVEL_LABEL, telHref, type CommuneAlert, type Pharmacy } from "@/lib/everyday";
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
    <Link href={href} className="card tap flex min-h-[112px] flex-col justify-between gap-2 p-3.5 hover:bg-paper/60 active:bg-line/50">
      <span className={`flex h-9 w-9 items-center justify-center rounded-full ${c}`}><Icon className="h-[18px] w-[18px]" /></span>
      <span className="min-w-0">
        <span className="block text-[14px] font-bold leading-tight">{title}</span>
        {value && <span className="mt-0.5 block truncate font-display text-[18px] font-bold leading-tight">{value}</span>}
        {hint && <span className="mt-0.5 block truncate text-[12px] leading-snug text-muted">{hint}</span>}
      </span>
    </Link>
  );
}

export function PharmacyRow({ p, lang, showZone = true }: { p: Pharmacy; lang: Lang; showZone?: boolean }) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green/10 font-bold text-green-deep">+</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold leading-snug">{p.name}</span>
        {(showZone || p.place) && <span className="block text-[13px] leading-snug text-muted">{[showZone ? p.zone : null, p.place].filter(Boolean).join(" · ")}</span>}
      </span>
      {p.phone && (
        <a href={telHref(p.phone)} className="btn-soft btn-sm flex-none whitespace-nowrap" aria-label={`${lang === "fr" ? "Appeler" : "Call"} ${p.name}`}>
          <I.phone className="h-4 w-4" />
          <span className="tabular-nums">{p.phone}</span>
        </a>
      )}
    </li>
  );
}

export function SourceNote({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-4 text-[12px] leading-relaxed text-muted">{children}</p>;
}

export const fcfa = (n: number, lang: Lang) => `${n.toLocaleString(lang === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: 3 })} FCFA`;

/** A plain GET form to switch commune on the daily-service pages (works without JavaScript). */
export function CommunePicker({ action, communeId, lang, allLabel }: { action: string; communeId: number | null; lang: Lang; allLabel?: string }) {
  return (
    <form action={action} className="flex gap-2">
      <label className="flex-1">
        <span className="sr-only">{lang === "fr" ? "Commune" : "Commune"}</span>
        <select name="commune" className="select h-11" defaultValue={communeId ?? ""}>
          <option value="">{allLabel ?? (lang === "fr" ? "Toutes les communes" : "All communes")}</option>
          {[...communes].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <button type="submit" className="btn-ghost h-11">OK</button>
    </form>
  );
}

/** Whether this member may publish alerts or offers (mirror of can_publish_service in 0015). */
export function canPublishService(v: { is_moderator: boolean; is_admin: boolean; is_owner?: boolean; verified: boolean; account_type: string } | null) {
  if (!v) return false;
  return v.is_moderator || v.is_admin || Boolean(v.is_owner) || (v.verified && ["institution", "elu", "media"].includes(v.account_type));
}
