import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { communeLabel } from "@/lib/ci-geo";
import { communeSlug } from "@/lib/communes";
import { getMyPrivate } from "@/lib/data/people";
import { AT_THE_MAIRIE, MODE_LABEL, PORTALS, THEMES, THEME_ORDER, demarches as demarchesFr } from "@/lib/demarches";
import { PORTALS_EN, demarcheIn } from "@/lib/demarches-en";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";
import { AnchorPills } from "./anchors";
import { ModeBadge, ThemeIcon } from "./ui";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Démarches" : "Procedures", description: fr ? "Les démarches officielles en Côte d'Ivoire, ce qui se fait en ligne, où aller et quoi apporter : certificat de nationalité, casier judiciaire, carte d'identité, passeport, état civil, CMU, CNPS, permis, entreprise, impôts." : "Official procedures in Côte d'Ivoire, what can be done online, where to go and what to bring: nationality certificate, criminal record, ID card, passport, civil status, CMU, CNPS, driving licence, business, taxes." };
}

/** The procedures people ask for most, shown first. */
const FEATURED = ["certificat-nationalite", "casier-judiciaire", "carte-identite", "passeport"];

const Chevron = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 flex-none text-muted" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="m9 6 6 6-6 6" /></svg>
);

export default async function DemarchesPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const demarches = demarchesFr.map((d) => demarcheIn(d, lang));
  const demarcheById = new Map(demarches.map((d) => [d.id, d]));
  const online = demarches.filter((d) => d.mode !== "office").length;
  const priv = viewer ? await getMyPrivate() : null;
  const place = communeLabel(priv?.vote_commune_id, lang);

  return (
    <>
      <PageHeader title={fr ? "Démarches" : "Procedures"} notHeading />
      <section className="px-4 pb-4 pt-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-orange">{fr ? "Démarches officielles" : "Official procedures"}</p>
        <h1 className="mt-1 font-display text-[26px] font-bold leading-tight">{fr ? "Vos démarches, au bon endroit" : "Your procedures, in the right place"}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          {fr
            ? `${online} démarches sur ${demarches.length} se font déjà en ligne, au moins en partie. Chaque fiche renvoie au site officiel et dit quoi apporter.`
            : `${online} of ${demarches.length} procedures can already be done online, at least in part. Each page links to the official site and says what to bring.`}
        </p>
      </section>

      <AnchorPills
        label={fr ? "Thèmes" : "Topics"}
        items={[
          { id: "commune", label: fr ? "Ma commune" : "My commune" },
          ...THEME_ORDER.map((t) => ({ id: t, label: fr ? THEMES[t].fr : THEMES[t].en })),
          { id: "portails", label: fr ? "Portails" : "Portals" },
        ]}
      />

      {/* Everyday tools that sit with the procedures. */}
      <section data-tour="demarches-tools" className="border-b border-line px-4 py-4">
        <div className="grid grid-cols-3 gap-2">
          {[
            { href: "/demarches/rappels", icon: "clock" as const, fr: "Mes rappels", en: "Reminders", hint: { fr: "Expiration de vos papiers", en: "When papers expire" } },
            { href: "/demarches/emplois", icon: "briefcase" as const, fr: "Emplois", en: "Jobs", hint: { fr: "Offres et concours", en: "Offers and exams" } },
            { href: "/demarches/elections", icon: "ballot" as const, fr: "Élections", en: "Elections", hint: { fr: "Liste électorale", en: "Electoral list" } },
          ].map((x) => {
            const Icon = I[x.icon];
            return (
              <Link key={x.href} href={x.href} className="card tap press flex flex-col gap-2 p-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-green/10 text-green-deep"><Icon className="h-[18px] w-[18px]" /></span>
                <span className="text-[14px] font-bold leading-tight">{fr ? x.fr : x.en}</span>
                <span className="text-[12px] leading-snug text-muted">{fr ? x.hint.fr : x.hint.en}</span>
              </Link>
            );
          })}
        </div>
      </section>

      {/* The most requested ones. */}
      <section data-tour="demarches-top" className="border-b border-line px-4 py-5">
        <h2 className="section-title">{fr ? "Les plus demandées" : "Most requested"}</h2>
        <ul className="mt-3 space-y-2">
          {FEATURED.map((id) => demarcheById.get(id)!).map((d) => (
            <li key={d.id}>
              <Link href={`/demarches/${d.id}`} className="tap-row card flex items-start gap-3 p-3.5">
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green/10 text-green-deep"><ThemeIcon theme={d.theme} className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold leading-snug">{d.title}</span>
                  <span className="mt-0.5 block text-[13px] leading-snug text-muted">{(d.cost ?? d.organisme).split(" (")[0]}</span>
                  <span className="mt-1.5 block"><ModeBadge mode={d.mode} lang={lang} /></span>
                </span>
                <I.back className="mt-3 h-4 w-4 flex-none rotate-180 text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* Local: what is done at the town hall, with the viewer's commune. */}
      <section id="commune" className="border-b border-line px-4 py-5">
        <h2 className="section-title">{place ? (fr ? `Ma commune : ${place.commune}` : `My commune: ${place.commune}`) : fr ? "À la mairie" : "At the town hall"}</h2>
        <p className="mt-1 text-[14px] leading-snug text-muted">
          {place
            ? fr ? `Ces démarches se font à la mairie de ${place.commune} (${place.region}).` : `These are done at the ${place.commune} town hall (${place.region}).`
            : fr ? "Ces démarches se font à la mairie. Indiquez votre commune pour voir la vôtre." : "These are done at the town hall. Set your commune to see yours."}
        </p>
        <ul className="mt-3 divide-y divide-line card">
          {AT_THE_MAIRIE.map((id) => demarcheById.get(id)!).map((d) => (
            <li key={d.id}>
              <Link href={`/demarches/${d.id}`} className="tap-row flex items-center justify-between gap-3 px-3.5 py-3 text-[15px]">
                <span className="min-w-0 font-semibold leading-snug">{d.title}</span>
                <Chevron />
              </Link>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          {place ? (
            <>
              <Link href={`/decouvertes/${communeSlug(priv!.vote_commune_id!)}`} className="btn-soft btn-sm">{fr ? `Découvrir ${place.commune}` : `Discover ${place.commune}`}</Link>
              <Link href="/ma-commune" className="btn-ghost btn-sm">{fr ? "Mon maire et mes élus" : "My mayor and officials"}</Link>
            </>
          ) : (
            <>
              <Link href={viewer ? "/ma-commune" : "/inscription"} className="btn-soft btn-sm">{fr ? "Indiquer ma commune" : "Set my commune"}</Link>
              <Link href="/decouvertes" className="btn-ghost btn-sm">{fr ? "Découvrir les communes" : "Discover the communes"}</Link>
            </>
          )}
        </div>
      </section>

      {/* Every procedure, by topic. */}
      {THEME_ORDER.map((t) => {
        const items = demarches.filter((d) => d.theme === t);
        if (!items.length) return null;
        return (
          <section key={t} id={t} className="border-b border-line">
            <h2 className="flex items-center gap-2 px-4 pt-4 font-display text-[18px] font-bold">
              <ThemeIcon theme={t} className="h-5 w-5 text-orange" />
              {fr ? THEMES[t].fr : THEMES[t].en}
            </h2>
            <ul className="pb-2">
              {items.map((d) => (
                <li key={d.id}>
                  <Link href={`/demarches/${d.id}`} className="tap-row flex items-start gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-bold leading-snug">{d.title}</span>
                      <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-muted">{d.summary}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-2">
                        <ModeBadge mode={d.mode} lang={lang} />
                        {d.cost && <span className="text-[12px] text-muted">{d.cost.split(".")[0]}</span>}
                      </span>
                    </span>
                    <I.back className="mt-1 h-4 w-4 flex-none rotate-180 text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <section id="portails" className="border-b border-line px-4 py-5">
        <h2 className="section-title">{fr ? "Portails officiels" : "Official portals"}</h2>
        <ul className="mt-3 space-y-2">
          {PORTALS.map((p) => (
            <li key={p.u}>
              <a href={p.u} target="_blank" rel="noopener noreferrer" className="tap-row flex items-center gap-3 card p-3.5">
                <I.globe className="h-5 w-5 flex-none text-green-deep" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold">{p.l} ↗</span>
                  <span className="block text-[13px] leading-snug text-muted">{fr ? p.d : PORTALS_EN[p.l] ?? p.d}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </section>
      <p className="px-4 py-5 text-[12px] leading-relaxed text-muted">
        {fr
          ? `Les montants, délais et pièces changent : vérifiez toujours auprès du service officiel avant de vous déplacer. POLITIQUE n'est pas un service de l'État et ne collecte aucun paiement. Légende : ${MODE_LABEL.online.fr}, ${MODE_LABEL.partial.fr}, ${MODE_LABEL.office.fr}.`
          : "Fees, delays and documents change: always check with the official service before going. POLITIQUE is not a government service and collects no payment."}
      </p>
    </>
  );
}
