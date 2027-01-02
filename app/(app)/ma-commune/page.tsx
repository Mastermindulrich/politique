import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AlertCard, Tile, fcfa } from "@/app/components/everyday";
import { WeatherCard, WeatherSkeleton } from "@/app/components/weather-card";
import { OfficialCard, StatusChip } from "@/app/components/official-card";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { communeById, communeLabel, departmentById, placeName, regionById } from "@/lib/ci-geo";
import { nearestCommunes } from "@/lib/commune-coords";
import { communeSlug } from "@/lib/communes";
import { activeAlerts, currentPrices, openOpportunities, pharmaciesNow } from "@/lib/data/everyday";
import { noticeMonth, noticeOver } from "@/lib/price-meta";
import { attachProfiles, getMyPrivate } from "@/lib/data/people";
import { REPORT_LABEL, REPORT_STATUS, USEFUL_NUMBERS, dutyOver, telHref, type ReportCategory } from "@/lib/everyday";
import { t as dict, formatDate } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Barometer, Interpellation, Official, Permanence, Proposition } from "@/lib/types";
import { must, orNull } from "@/lib/must-read";
import { LoadFailed } from "@/app/components/ui/load-failed";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Ma commune" : "My commune" };
}

/**
 * "Ma commune": everything about where the member votes, in one place. Their elected
 * officials (formerly "Mes élus"), what is happening today (alerts, on-duty pharmacies,
 * prices), what neighbours report and propose, and the civic tools.
 */
export default async function MyCommunePage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1&next=/ma-commune");
  const lang = viewer.lang;
  const fr = lang === "fr";
  const t = dict(lang);
  const supabase = await createClient();
  const priv = await getMyPrivate();
  const cid = priv?.vote_commune_id ?? null;
  const place = communeLabel(cid, lang);
  const placeText = place
    ? `${place.commune} · ${place.region}`
    : priv?.vote_department_id
      ? placeName(departmentById.get(priv.vote_department_id)?.name ?? "", lang)
      : priv?.vote_region_id
        ? placeName(regionById.get(priv.vote_region_id)?.name ?? "", lang)
        : null;

  // The match happens inside the database function; nothing about the place leaves this request.
  // Each part may fail alone: null means it could not be read, and the page says so.
  const known = await orNull(supabase.rpc("my_officials").then((r) => attachProfiles(supabase, (must(r, "my officials").data ?? []) as Official[])));
  const officials = known ?? [];
  const ids = officials.map((o) => o.id);
  const now = new Date().toISOString();

  const [alerts, allPharmacies, prices, jobs, interRes, permRes, baroRes, reportsRes] = await Promise.all([
    orNull(activeAlerts(supabase, cid, 5)),
    cid ? orNull(pharmaciesNow(supabase, null)).then((r) => r ?? []) : Promise.resolve([]),
    orNull(currentPrices(supabase)).then((r) => r ?? []),
    orNull(openOpportunities(supabase, { communeId: cid, limit: 40 })).then((r) => r ?? []),
    ids.length ? supabase.from("interpellations").select("*").in("official_id", ids).eq("status", "ouverte").order("upvotes_count", { ascending: false }).limit(4) : Promise.resolve({ data: [] }),
    ids.length ? supabase.from("permanences").select("*").in("official_id", ids).in("status", ["planifiee", "en_cours"]).order("starts_at").limit(3) : Promise.resolve({ data: [] }),
    supabase.from("barometers").select("*").lte("opens_at", now).gte("closes_at", now).order("month", { ascending: false }).limit(1).maybeSingle(),
    cid ? orNull(supabase.from("propositions").select("*").eq("commune_id", cid).order("created_at", { ascending: false }).limit(4).then((r) => must(r, "reports"))) : Promise.resolve({ data: [] }),
  ]);
  const interpellations = (interRes.data ?? []) as Interpellation[];
  const permanences = (permRes.data ?? []) as Permanence[];
  const barometer = baroRes.data as Barometer | null;
  const reports = (reportsRes?.data ?? []) as (Proposition & { kind?: string; category?: ReportCategory | null })[];
  const byId = new Map(officials.map((o) => [o.id, o]));
  const superPrice = prices.find((p) => p.product === "super");
  // Before the new month's notice is out, the tile says which month its price is from.
  const priceOf = superPrice && noticeOver(superPrice) ? noticeMonth(superPrice.valid_from, fr) : null;
  // Saturday after 8 AM with the new list not out yet: last week's pharmacies are off duty.
  const onDuty = allPharmacies.filter((p) => !dutyOver(p.ends_on));
  const pharmacies = onDuty.filter((p) => p.commune_id === cid);
  // No list for the commune this week: say where the nearest one is.
  const nearest = cid && pharmacies.length === 0 ? nearestCommunes(cid, onDuty.map((p) => p.commune_id).filter((x): x is number => x !== null), 1)[0] : undefined;
  const emergency = USEFUL_NUMBERS.filter((n) => n.group === "urgence").slice(0, 3);
  const q = cid ? `?commune=${cid}` : "";

  return (
    <>
      <PageHeader title={fr ? "Ma commune" : "My commune"} subtitle={place?.commune} notHeading />

      <section className="border-b border-line px-4 py-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-orange">{formatDate(now, lang)}</p>
        <h1 className="mt-1 font-display text-[26px] font-bold leading-tight">{place ? place.commune : fr ? "Votre commune" : "Your commune"}</h1>
        {placeText ? (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[14px] text-muted">
            {/* The pin sits in the sentence: on a phone it must never end up alone on its own line. */}
            <span><I.pin className="mr-1.5 inline h-4 w-4 align-[-3px] text-green-deep" />{t.myOfficials.yourVotingPlace} <b className="text-ink">{placeText}</b></span>
            <span className="chip bg-paper text-muted">{t.myOfficials.privateNote}</span>
            <Link href="/parametres#vote" className="text-action">{t.common.edit}</Link>
          </p>
        ) : (
          <p className="mt-2 text-[14px] text-muted">
            {t.myOfficials.setLocation} <Link href="/parametres#vote" className="text-action">{t.common.edit}</Link>
          </p>
        )}
      </section>

      {/* Today: what is going on, then the shortcuts. */}
      <section data-tour="commune-today" className="border-b border-line px-4 py-4">
        <div className="flex items-baseline justify-between">
          <h2 className="section-title">{fr ? "Aujourd'hui" : "Today"}</h2>
          <Link href={`/ma-commune/alertes${q}`} className="text-action text-[14px]">{fr ? "Toutes les alertes" : "All alerts"}</Link>
        </div>
        {cid && (
          <Suspense fallback={<WeatherSkeleton />}>
            <WeatherCard communeId={cid} lang={lang} />
          </Suspense>
        )}
        {!alerts ? (
          <LoadFailed lang={lang} className="mt-2" what={{ fr: "Les alertes n'ont pas pu être chargées.", en: "The alerts could not be loaded." }} />
        ) : alerts.length > 0 ? (
          <div className="mt-3 space-y-2">{alerts.slice(0, 3).map((a) => <AlertCard key={a.id} a={a} lang={lang} compact />)}</div>
        ) : (
          <p className="mt-2 text-[14px] text-muted">{fr ? "Aucune alerte en cours pour votre commune." : "No current alert for your commune."}</p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <Tile href={`/ma-commune/pharmacies${q}`} icon="cross" title={fr ? "Pharmacies de garde" : "On-duty pharmacies"} value={cid && pharmacies.length ? String(pharmacies.length) : undefined} hint={cid ? (pharmacies.length ? (fr ? "cette semaine" : "this week") : nearest ? `${communeById.get(nearest.id)?.name} · ${Math.round(nearest.km)} km` : onDuty.length === 0 ? (fr ? "Nouvelle liste attendue" : "New list expected") : fr ? "Liste de la semaine" : "This week's list") : fr ? "Par commune" : "By commune"} />
          <Tile href="/ma-commune/prix" icon="fuel" title={priceOf ? (fr ? "Prix officiels" : "Official prices") : fr ? "Prix du mois" : "Prices this month"} value={superPrice ? fcfa(superPrice.price_fcfa, lang) : undefined} hint={superPrice ? (priceOf ? (fr ? `le super en ${priceOf}` : `super, ${priceOf}`) : fr ? "le litre de super" : "per litre of super") : undefined} tone="orange" />
          <Tile href="/ma-commune/numeros" icon="phone" title={fr ? "Numéros utiles" : "Useful numbers"} value="185 · 180 · 170" hint={fr ? "SAMU, pompiers, police" : "Ambulance, fire, police"} tone="ink" />
          <Tile href={`/idees${q}${q ? "&" : "?"}type=signalement`} icon="alert" title={fr ? "Signaler un problème" : "Report a problem"} hint={fr ? "Route, ordures, éclairage…" : "Road, rubbish, lights…"} tone="orange" />
          <Tile href="/demarches/emplois" icon="briefcase" title={fr ? "Emplois et concours" : "Jobs and exams"} value={jobs.length ? String(jobs.length) : undefined} hint={jobs.length === 0 ? (fr ? "Offres et concours" : "Offers and exams") : jobs.length === 1 ? (fr ? "offre ouverte" : "open offer") : fr ? "offres ouvertes" : "open offers"} />
          <Tile href="/demarches/rappels" icon="clock" title={fr ? "Mes rappels" : "My reminders"} hint={fr ? "CNI, passeport, permis…" : "ID, passport, licence…"} tone="ink" />
        </div>
        <ul className="mt-3 flex flex-wrap gap-2">
          {emergency.map((n) => (
            <li key={n.id}>
              <a href={telHref(n.numbers[0])} className="pill flex items-center gap-1.5"><I.phone className="h-3.5 w-3.5" />{n.name[lang]} <b className="tabular-nums">{n.numbers[0]}</b></a>
            </li>
          ))}
        </ul>
      </section>

      {/* The elected officials for where the member votes. */}
      <section id="elus" data-tour="commune-elus" className="scroll-mt-16 border-b border-line">
        <div className="flex items-baseline justify-between px-4 pt-4">
          <h2 className="section-title">{t.myOfficials.title}</h2>
          <Link href="/elus" className="text-action text-[14px]">{fr ? "Tous les élus" : "All officials"}</Link>
        </div>
        {!known ? (
          <LoadFailed lang={lang} className="px-4 py-3" what={{ fr: "Vos élus n'ont pas pu être chargés.", en: "Your officials could not be loaded." }} />
        ) : officials.length === 0 ? (
          <p className="px-4 py-4 text-[14px] text-muted">{placeText ? t.myOfficials.none : t.myOfficials.setLocation}</p>
        ) : (
          <>
            <ul>{officials.map((o) => <li key={o.id}><OfficialCard o={o} lang={lang} /></li>)}</ul>
            {officials.some((o) => o.profile_id) && (
              <div className="px-4 pb-4 pt-1">
                <Link href="/listes/mes-elus" className="btn-ghost btn-sm">{fr ? "Suivre tous mes élus" : "Follow all my officials"}</Link>
              </div>
            )}
          </>
        )}
      </section>

      {permanences.length > 0 && (
        <section className="border-b border-line">
          <h2 className="px-4 pt-4 font-display text-[18px] font-bold">{t.permanence.upcoming}</h2>
          <ul>
            {permanences.map((p) => (
              <li key={p.id}>
                <Link href={p.post_id ? `/p/${p.post_id}` : `/elus/${p.official_id}`} className="tap-row flex items-start gap-3 px-4 py-3">
                  <I.calendar className="mt-0.5 h-5 w-5 flex-none text-green-deep" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-[15px] font-bold">{p.title} <StatusChip status={p.status} label={t.permanence.status[p.status]} /></span>
                    <span className="block text-[13px] text-muted">{byId.get(p.official_id)?.full_name} · {formatDate(p.starts_at, lang, true)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* What neighbours report and propose. */}
      <section data-tour="commune-ideas" className="border-b border-line">
        <div className="flex items-baseline justify-between px-4 pt-4">
          <h2 className="section-title">{fr ? "Signalements et idées" : "Reports and ideas"}</h2>
          <Link href={`/idees${q}`} className="text-action text-[14px]">{t.common.showMore}</Link>
        </div>
        {!reportsRes ? (
          <LoadFailed lang={lang} className="px-4 py-3" />
        ) : reports.length === 0 ? (
          <p className="px-4 py-3 text-[14px] text-muted">{fr ? "Rien encore pour votre commune. Signalez un problème ou proposez une idée : le maire le voit." : "Nothing yet for your commune. Report a problem or propose an idea: the mayor sees it."}</p>
        ) : (
          <ul>
            {reports.map((r) => {
              const isReport = r.kind === "signalement";
              const cat = r.category ? REPORT_LABEL[r.category] : null;
              return (
                <li key={r.id}>
                  <Link href={`/idees${q}${q ? "&" : "?"}type=${isReport ? "signalement" : "idee"}#${r.id}`} className="tap-row flex items-center gap-3 px-4 py-3">
                    <span aria-hidden="true" className="flex h-10 w-10 flex-none items-center justify-center rounded-xl border border-line text-[17px]">{isReport ? cat?.emoji ?? "📌" : "💡"}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold">{r.title}</span>
                      <span className="block text-[13px] text-muted">{isReport ? REPORT_STATUS[r.status][lang] : t.ideas.status[r.status]} · {r.votes_count} {isReport ? (fr ? "confirmations" : "confirmations") : fr ? "soutiens" : "supporters"}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap gap-2 px-4 pb-4 pt-1">
          <Link href={`/idees${q}${q ? "&" : "?"}type=signalement&nouveau=1`} data-tour="commune-report" className="btn-soft btn-sm"><I.alert className="h-4 w-4" />{fr ? "Signaler" : "Report"}</Link>
          <Link href={`/idees${q}${q ? "&" : "?"}type=idee&nouveau=1`} className="btn-ghost btn-sm"><I.bulb className="h-4 w-4" />{fr ? "Proposer une idée" : "Propose an idea"}</Link>
        </div>
      </section>

      {interpellations.length > 0 && (
        <section className="border-b border-line">
          <h2 className="px-4 pt-4 font-display text-[18px] font-bold">{t.myOfficials.interpellations}</h2>
          <ul>
            {interpellations.map((i) => (
              <li key={i.id}>
                <Link href={`/interpellations/${i.id}`} className="tap-row flex items-center gap-3 px-4 py-3">
                  <span className="flex h-11 w-11 flex-none flex-col items-center justify-center rounded-xl border border-line text-[13px] font-bold">{i.upvotes_count}</span>
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold leading-snug">{i.title}</span>
                    <span className="block truncate text-[13px] text-muted">→ {byId.get(i.official_id)?.full_name}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-3 p-4 sm:grid-cols-2">
        <Link href="/barometre" data-tour="commune-barometer" className="tap-row card p-4">
          <I.chart className="h-6 w-6 text-green-deep" />
          <h2 className="mt-2 font-display text-[17px] font-bold">{t.myOfficials.barometer}</h2>
          <p className="mt-1 text-[14px] text-muted">{barometer ? barometer.question : baroRes.error ? t.barometer.intro : t.barometer.none}</p>
        </Link>
        <Link href="/demarches/elections" className="tap-row card p-4">
          <I.ballot className="h-6 w-6 text-green-deep" />
          <h2 className="mt-2 font-display text-[17px] font-bold">{fr ? "Élections" : "Elections"}</h2>
          <p className="mt-1 text-[14px] text-muted">{fr ? "Liste électorale, carte d'électeur, prochains scrutins et comment voter." : "Electoral roll, voter card, upcoming elections and how to vote."}</p>
        </Link>
        <Link href={cid ? `/decouvertes/${communeSlug(cid)}` : "/decouvertes"} className="tap-row card p-4">
          <I.pin className="h-6 w-6 text-orange" />
          <h2 className="mt-2 font-display text-[17px] font-bold">{fr ? "Découvrir" : "Discover"} {place?.commune ?? ""}</h2>
          <p className="mt-1 text-[14px] text-muted">{fr ? "Ce que votre commune a de spécial : sites, culture, saveurs et fêtes." : "What makes your commune special: sights, culture, flavours and festivals."}</p>
        </Link>
        <Link href="/demarches#commune" className="tap-row card p-4">
          <I.clipboard className="h-6 w-6 text-orange" />
          <h2 className="mt-2 font-display text-[17px] font-bold">{fr ? "Démarches à la mairie" : "At the town hall"}</h2>
          <p className="mt-1 text-[14px] text-muted">{fr ? "État civil, légalisation, certificat de résidence : où aller et quoi apporter." : "Civil status, certified copies, residence certificate: where to go and what to bring."}</p>
        </Link>
      </div>
    </>
  );
}
