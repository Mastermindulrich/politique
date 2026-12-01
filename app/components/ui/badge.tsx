import type { AccountType } from "@/lib/types";
import { brand, smallMarkSvg } from "@/lib/brand";

export const badgeColor: Record<AccountType, string> = {
  citoyen: "#0A7A4A",
  elu: "#0A7A4A",
  institution: "#5B6168",
  media: "#F07C00",
};

/** The verified badge. Green for elected officials, orange for media, grey for institutions. */
export function VerifiedBadge({ type, size = 18, title = "Compte vérifié" }: { type: AccountType; size?: number; title?: string }) {
  return (
    <svg role="img" aria-label={title} viewBox="0 0 24 24" width={size} height={size} className="inline-block flex-none align-text-bottom">
      <path fill={badgeColor[type]} d="M12 2.5 14.6 5l3.5-.4.9 3.4 3 1.9-1.6 3.1 1.6 3.1-3 1.9-.9 3.4-3.5-.4L12 21.5 9.4 19l-3.5.4L5 16l-3-1.9L3.6 11 2 7.9l3-1.9.9-3.4L9.4 5z" />
      <path d="m8.5 12 2.3 2.3L15.5 9.5" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function TypeChip({ type, label }: { type: AccountType; label: string }) {
  const cls = type === "elu" ? "bg-green-soft text-green-deep" : type === "media" ? "bg-orange-soft text-orange" : type === "institution" ? "bg-paper text-muted" : "bg-paper text-muted";
  return <span className={`chip ${cls}`}>{label}</span>;
}

export const OWNER_LABEL = { fr: "Fondateur de POLITIQUE", en: "Founder of POLITIQUE" } as const;
type BadgeLang = keyof typeof OWNER_LABEL;
const LOGO_BADGE_LABEL = { fr: "Badge POLITIQUE", en: "POLITIQUE badge" } as const;

/**
 * The founder's badge: the POLITIQUE Hémicycle mark (the small version from lib/brand.ts) on an
 * ink seal. Only one account can ever show it: it reads profiles.is_owner, which the database
 * lets no one set or change (see migration 0005_owner_badge.sql). Its hover title says
 * "Founder of POLITIQUE", except in his own profile header, where it is just "POLITIQUE badge".
 */
export function OwnerBadge({ size = 18, lang = "fr", plain = false }: { size?: number; lang?: BadgeLang; plain?: boolean }) {
  const label = plain ? LOGO_BADGE_LABEL[lang] : OWNER_LABEL[lang];
  return (
    <svg role="img" aria-label={label} viewBox="0 0 24 24" width={size} height={size} className="inline-block flex-none align-text-bottom">
      <title>{label}</title>
      <circle cx="12" cy="12" r="11.2" fill={brand.ink} stroke="#3A3F47" strokeWidth="0.8" />
      <g transform="translate(12 12.2) scale(.0205) translate(-512 -522)" dangerouslySetInnerHTML={{ __html: smallMarkSvg() }} />
    </svg>
  );
}

type Badged = { verified?: boolean | null; is_owner?: boolean | null; account_type: AccountType };

/**
 * The badge shown after a name. The founder gets the POLITIQUE logo badge instead of the
 * verified tick (`profileHeader` drops the founder wording from its title on his own profile);
 * everyone else gets the verified tick when verified.
 */
export function NameBadge({ p, size = 18, lang = "fr", verifiedTitle, profileHeader = false }: { p: Badged; size?: number; lang?: BadgeLang | string; verifiedTitle?: string; profileHeader?: boolean }) {
  const l: BadgeLang = lang === "en" ? "en" : "fr";
  if (p.is_owner) return <OwnerBadge size={size} lang={l} plain={profileHeader} />;
  if (p.verified) return <VerifiedBadge type={p.account_type} size={size} title={verifiedTitle ?? (l === "en" ? "Verified account" : "Compte vérifié")} />;
  return null;
}
