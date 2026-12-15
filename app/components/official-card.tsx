import Link from "next/link";
import * as geo from "@/lib/ci-geo";
import { officialPlace } from "@/lib/data/people";
import { t as dict } from "@/lib/i18n";
import type { Official } from "@/lib/types";
import { Avatar } from "./ui/avatar";
import { NameBadge } from "./ui/badge";
import { officialTitle, officialNote } from "@/lib/official-title";

export function OfficialCard({ o, lang, highlight = false }: { o: Official; lang: "fr" | "en"; highlight?: boolean }) {
  const t = dict(lang);
  return (
    <Link href={`/elus/${o.id}`} className={`flex items-center gap-3 border-b border-line px-4 py-3.5 tap-row ${highlight ? "bg-green-soft/40" : ""}`}>
      <Avatar src={o.profile?.avatar_url ?? o.photo_url} name={o.full_name} size={48} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-[16px] font-bold leading-snug">
          <span className={`line-clamp-2 break-words ${o.vacant ? "text-muted" : ""}`}>{o.vacant ? (lang === "fr" ? "Poste vacant" : "Vacant office") : o.full_name}</span>
          {o.profile && <NameBadge p={{ ...o.profile, account_type: "elu" }} size={17} lang={lang} />}
        </span>
        <span className="block line-clamp-2 text-[14px] leading-snug text-muted">
          {officialTitle(o.title, lang) ?? `${t.officials.mandates[o.mandate]} · ${officialPlace(o, geo)}`}
          {o.party ? ` · ${o.party}` : ""}
        </span>
        {o.role && <span className="block line-clamp-2 text-[13px] font-semibold leading-snug text-ink/80">{officialTitle(o.role, lang)}</span>}
        <span className={`mt-1 inline-flex items-center gap-1.5 text-[12px] font-semibold ${o.profile_id ? "text-green-deep" : "text-muted"}`}><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${o.profile_id ? "bg-green" : "bg-line"}`} />{o.profile_id ? t.myOfficials.claimed : t.myOfficials.unclaimed}</span>
      </span>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[18px] w-[18px] flex-none text-muted/70" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="m9 5 7 7-7 7" /></svg>
    </Link>
  );
}

const STATUS_TONE: Record<string, string> = {
  ouverte: "bg-orange-soft text-orange",
  repondue: "bg-green-soft text-green-deep",
  classee: "bg-paper text-muted",
  annoncee: "bg-paper text-muted",
  en_cours: "bg-orange-soft text-orange",
  tenue: "bg-green-soft text-green-deep",
  partiellement_tenue: "bg-green-soft text-green-deep",
  non_tenue: "bg-ink text-bg",
  planifiee: "bg-paper text-muted",
  terminee: "bg-paper text-muted",
  annulee: "bg-paper text-muted",
  nouvelle: "bg-paper text-muted",
  etudiee: "bg-orange-soft text-orange",
  adoptee: "bg-green-soft text-green-deep",
  refusee: "bg-ink text-bg",
};

export function StatusChip({ status, label }: { status: string; label: string }) {
  return <span className={`chip ${STATUS_TONE[status] ?? "bg-paper text-muted"}`}>{label}</span>;
}
