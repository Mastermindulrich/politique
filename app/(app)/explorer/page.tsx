import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { Feed } from "@/app/components/feed";
import { LiveRail } from "@/app/components/live/lives-list";
import { FollowButton } from "@/app/components/follow-button";
import { SearchBox } from "@/app/components/shell/search-box";
import { Empty, Tabs } from "@/app/components/shell/shell";
import { Avatar } from "@/app/components/ui/avatar";
import { NameBadge } from "@/app/components/ui/badge";
import { I } from "@/app/components/ui/icons";
import { SmartImg } from "@/app/components/ui/smart-img";
import { communeById, communes, placeName } from "@/lib/ci-geo";
import { communePlace, communeSlug, coverTone, photoSrc, showcaseById, showcases } from "@/lib/communes";
import { fetchByCommune, searchPosts } from "@/lib/data/posts";
import { type Trend, trendsIn, visitorSuggestions } from "@/lib/data/shared-lists";
import { searchPharmacies } from "@/lib/data/everyday";
import { loadCommune } from "@/lib/feed-actions";
import { plural, t as dict } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Official, Profile } from "@/lib/types";
import type { Lang } from "@/lib/content";
import { OPPORTUNITY_LABEL, pharmacyName, type OpportunityKind } from "@/lib/everyday";
import { communeInQuery, searchStatic, type Hit } from "@/lib/search-static";
import { CityPicker } from "./city-picker";
import { Pills } from "./pills";
import { officialTitle, officialNote } from "@/lib/official-title";
import { taglineIn } from "@/lib/communes-en";
import { must, orNull } from "@/lib/must-read";

/** One block of search results that are not people or posts. */
/**
 * While no hashtag is trending (a young network, or a quiet commune), the trends block offers the
 * pages people come for most instead of an empty box. Labelled as the essentials, never as
 * "popular": we do not count searches. In a commune view, the pharmacies link opens that commune.
 */
function usefulNow(cityId: number | null, lang: Lang) {
  const fr = lang === "fr";
  const town = cityId ? communeById.get(cityId)?.name : null;
  return [
    { href: cityId ? `/ma-commune/pharmacies?commune=${cityId}` : "/ma-commune/pharmacies", Icon: I.cross, title: fr ? "Pharmacies de garde" : "On-duty pharmacies", sub: town ? (fr ? `Cette semaine, à ${town} et autour` : `This week, in and around ${town}`) : (fr ? "Cette semaine, commune par commune" : "This week, commune by commune") },
    { href: "/demarches/emplois", Icon: I.briefcase, title: fr ? "Emplois et concours" : "Jobs and exams", sub: fr ? "Offres et concours ouverts, mis à jour chaque jour" : "Open offers and exams, updated daily" },
    { href: "/demarches/passeport", Icon: I.clipboard, title: fr ? "Passeport" : "Passport", sub: fr ? "Pièces, prix, délais, rendez-vous en ligne" : "Documents, fees, delays, online booking" },
    { href: "/demarches/carte-identite", Icon: I.clipboard, title: fr ? "Carte nationale d'identité" : "National ID card", sub: fr ? "Où la demander et ce qu'il faut apporter" : "Where to apply and what to bring" },
    { href: "/ma-commune/numeros", Icon: I.phone, title: fr ? "Numéros utiles" : "Useful numbers", sub: fr ? "Police, pompiers, SAMU, urgences" : "Police, fire, ambulance, emergencies" },
  ];
}

function HitSection({ title, hits, icon }: { title: string; hits: Hit[]; icon: keyof typeof I }) {
  if (!hits.length) return null;
  const Icon = I[icon];
  return (
    <section className="border-b border-line">
      <h2 className="px-4 pt-3 font-display text-[18px] font-bold">{title}</h2>
      <ul className="pb-1">
        {hits.map((h) => (
          <li key={h.href + h.title}>
            <Link href={h.href} className="tap-row flex items-center gap-3 px-4 py-2.5">
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><Icon className="h-5 w-5" /></span>
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-bold">{h.title}</span>
                <span className="block line-clamp-2 text-[13px] leading-snug text-muted">{h.hint}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return {
    title: fr ? "Explorer" : "Explore",
    description: fr
      ? "Chercher un élu, une commune, une démarche ou une pharmacie de garde en Côte d'Ivoire, et voir ce dont on parle aujourd'hui sur POLITIQUE."
      : "Search for an official, a commune, a procedure or an on-duty pharmacy in Côte d'Ivoire, and see what people are talking about today on POLITIQUE.",
  };
}

// The cities shown as quick filters; every commune stays reachable from the selector.
const CITIES = ["Cocody", "Yopougon", "Abobo", "Plateau", "Bouaké", "Yamoussoukro", "Korhogo", "San-Pédro", "Daloa", "Man", "Gagnoa", "Abengourou"];

// What a search can be narrowed to, as tabs under the search field (X's Top, People, ...).
const FOCUS = ["personnes", "elus", "posts"] as const;
type Focus = (typeof FOCUS)[number];

export default async function ExplorePage({ searchParams }: { searchParams: Promise<{ q?: string; ville?: string; f?: string }> }) {
  const { q: rawQ, ville, f: rawF } = await searchParams;
  const q = (rawQ ?? "").trim().slice(0, 100);
  const cityId = ville && communeById.has(Number(ville)) ? Number(ville) : null;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const t = dict(lang);
  const supabase = await createClient();
  const focus: Focus | null = FOCUS.includes(rawF as Focus) ? (rawF as Focus) : null;
  const fr0 = lang === "fr";
  const searchHref = (f: Focus | null) => `/explorer?q=${encodeURIComponent(q)}${f ? `&f=${f}` : ""}`;

  const header = (
    <div className="bar sticky top-0 z-30 border-b">
      <div className="px-4 py-2">
      <h1 className="sr-only">{t.explore.title}</h1>
      <SearchBox placeholder={t.explore.search} initial={q} cancelLabel={t.common.cancel} clearLabel={lang === "fr" ? "Effacer" : "Clear"} />
      {q ? (
        // A search: the results swipe from one kind to the next, like the home feeds.
        <Tabs
          label={fr0 ? "Résultats" : "Results"}
          pager
          preview={!viewer?.low_data}
          className="-mx-4 mt-1"
          items={[
            { href: searchHref(null), label: fr0 ? "Tout" : "All", on: !focus },
            { href: searchHref("posts"), label: fr0 ? "Publications" : "Posts", on: focus === "posts" },
            { href: searchHref("personnes"), label: fr0 ? "Personnes" : "People", on: focus === "personnes" },
            { href: searchHref("elus"), label: fr0 ? "Élus" : "Officials", on: focus === "elus" },
          ]}
        />
      ) : (
      <Pills
        label={t.explore.byCity}
        className="-mx-4 mt-2.5 px-4 pb-0.5"
        swipe
        items={[
          { href: "/explorer", label: t.explore.everywhere, on: !cityId },
          ...CITIES.flatMap((name) => {
            const c = communes.find((x) => x.name === name);
            return c ? [{ href: `/explorer?ville=${c.id}`, label: name, on: cityId === c.id }] : [];
          }),
        ]}
      />
      )}
      </div>
    </div>
  );

  // --- Search results -----------------------------------------------------------
  if (q) {
    const like = q.replace(/[%,()\\*]/g, "");
    const today = new Date().toISOString().slice(0, 10);
    // A tab asks only for its own kind of result, and more of it; "All" asks for a little of each.
    const all = !focus;
    const none = Promise.resolve({ data: [] });
    // Only a commune's name ("Bouaké"): its card first, with its own officials (mayor, deputy).
    const named = all ? communeInQuery(q) : null;
    const placeId = named && !named.rest ? named.id : null;
    const [people, posts, officials, pharmRes, jobsRes, placeOfficials] = await Promise.all([
      all || focus === "personnes" ? supabase.rpc("search_profiles", { q, lim: all ? 10 : 30 }) : none,
      all || focus === "posts" ? searchPosts(supabase, q, viewer?.id ?? null) : Promise.resolve([]),
      all || focus === "elus" ? supabase.from("officials").select("*").or(`full_name.ilike.%${like}%,title.ilike.%${like}%,party.ilike.%${like}%`).limit(all ? 5 : 30) : none,
      // One search bar for everything: this week's pharmacies and open offers too.
      all && like.length >= 3 ? orNull(searchPharmacies(supabase, like)).then((r) => r ?? []) : Promise.resolve([]),
      all && like.length >= 3 ? supabase.from("opportunities").select("id, title, organisation, kind").eq("status", "open").or(`deadline.is.null,deadline.gte.${today}`).or(`title.ilike.%${like}%,organisation.ilike.%${like}%`).limit(5) : Promise.resolve({ data: [] }),
      placeId ? supabase.from("officials").select("*").eq("commune_id", placeId).limit(4) : none,
    ]);
    // The accounts and officials asked for: a failed read is not "no result".
    must(people, "search people");
    must(officials, "search officials");
    const found = all ? searchStatic(q, lang) : { services: [], demarches: [], library: [], communes: [], numbers: [], place: null };
    const pharm = pharmRes.map((p) => ({ href: `/ma-commune/pharmacies?commune=${p.commune_id ?? ""}`, title: pharmacyName(p.name), hint: `${pharmacyName(p.zone)}${p.phone ? ` · ${p.phone}` : ""}` }));
    const jobs = ((jobsRes.data ?? []) as { id: string; title: string; organisation: string; kind: OpportunityKind }[]).map((o) => ({ href: `/demarches/emplois/${o.id}`, title: o.title, hint: `${OPPORTUNITY_LABEL[o.kind]?.[lang] ?? ""} · ${o.organisation}` }));
    const anyStatic = Boolean(found.place) || [found.services, found.demarches, found.library, found.communes, found.numbers].some((l) => l.length) || pharm.length > 0 || jobs.length > 0;
    const fr = lang === "fr";
    const profiles = (people.data ?? []) as Profile[];
    // So the button says "Abonné" for the accounts the viewer already follows.
    const followed = new Set<string>();
    const asked = new Set<string>();
    if (viewer && profiles.length) {
      const ids = profiles.map((p) => p.id);
      const [{ data: f }, { data: q }] = await Promise.all([
        supabase.from("follows").select("followee_id").eq("follower_id", viewer.id).in("followee_id", ids),
        supabase.from("follow_requests").select("followee_id").eq("follower_id", viewer.id).in("followee_id", ids),
      ]);
      for (const r of (q ?? []) as { followee_id: string }[]) asked.add(r.followee_id);
      for (const r of (f ?? []) as { followee_id: string }[]) followed.add(r.followee_id);
    }
    const local = (placeOfficials.data ?? []) as Official[];
    const offs = [...local, ...((officials.data ?? []) as Official[]).filter((o) => !local.some((l) => l.id === o.id))].slice(0, all ? 6 : 30);
    const placeShow = found.place ? showcaseById.get(found.place.id) : undefined;
    const placeAt = found.place ? communePlace(found.place.id) : null;
    const placeWhere = placeAt ? [placeAt.department !== found.place?.name ? placeAt.department : "", placeName(placeAt.region, lang)].filter(Boolean).join(" · ") : "";
    return (
      <>
        {header}
        {all && <LiveRail viewer={viewer} lang={lang} q={q} />}
        {found.place && (
          <section className="border-b border-line px-4 py-3" aria-label={found.place.name}>
            <Link href={`/decouvertes/${placeShow?.slug ?? communeSlug(found.place.id)}`} className="tap block">
              <span className="relative flex h-[132px] items-end overflow-hidden rounded-2xl" style={{ background: coverTone(placeShow?.district ?? placeWhere) }}>
                {placeShow?.photos[0] && !viewer?.low_data && (
                  <SmartImg fallback={null} src={photoSrc(placeShow.photos[0], 1080)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                )}
                <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                <span className="relative p-3 text-white">
                  <span className="block text-[12px] font-semibold uppercase tracking-[0.08em] text-white/85">{placeWhere || "Commune"}</span>
                  <span className="block font-display text-[21px] font-bold leading-tight">{found.place.name}</span>
                  <span className="line-clamp-1 text-[13px] text-white/90">{placeShow ? taglineIn(placeShow.slug, placeShow.tagline, lang) : fr ? "Découvrir la commune" : "Discover the commune"}</span>
                </span>
              </span>
            </Link>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              {[
                { href: `/ma-commune/pharmacies?commune=${found.place.id}`, label: fr ? "Pharmacies" : "Pharmacies", icon: "cross" as const },
                { href: `/explorer?ville=${found.place.id}`, label: fr ? "Ce qui s'y dit" : "What people say", icon: "reply" as const },
                { href: `/decouvertes/${placeShow?.slug ?? communeSlug(found.place.id)}`, label: fr ? "Découvrir" : "Discover", icon: "pin" as const },
              ].map((c) => {
                const Icon = I[c.icon];
                return (
                  <Link key={c.href} href={c.href} className="tap flex flex-col items-center gap-1 rounded-xl border border-line px-1 py-2 text-center text-[13px] font-semibold leading-tight">
                    <Icon className="h-5 w-5 text-green-deep" />
                    {c.label}
                  </Link>
                );
              })}
            </div>
          </section>
        )}
        {found.missing && (
          <p className="border-b border-line px-4 py-2.5 text-[14px] text-muted">
            {fr ? <>Rien ne contient tous vos mots. Résultats sans «&nbsp;<s>{found.missing}</s>&nbsp;»&nbsp;:</> : <>Nothing has all your words. Results without “<s>{found.missing}</s>”:</>}
          </p>
        )}
        <HitSection title={fr ? "Services" : "Services"} hits={found.services} icon="sparkle" />
        {offs.length > 0 && (
          <section className="border-b border-line">
            <h2 className="px-4 pt-3 font-display text-[18px] font-bold">{t.explore.officials}</h2>
            <ul>
              {offs.map((o) => (
                <li key={o.id}>
                  <Link href={`/elus/${o.id}`} className="tap-row flex items-center gap-3 px-4 py-3">
                    <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><I.landmark className="h-5 w-5" /></span>
                    <span className="min-w-0">
                      <span className="block line-clamp-2 text-[15px] font-bold leading-snug">{o.full_name}</span>
                      <span className="block line-clamp-2 text-[13px] leading-snug text-muted">{officialTitle(o.title, lang) ?? t.officials.mandates[o.mandate]}{o.party ? ` · ${o.party}` : ""}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {profiles.length > 0 && (
          <section className="border-b border-line">
            <h2 className="px-4 pt-3 font-display text-[18px] font-bold">{t.explore.people}</h2>
            <ul>
              {profiles.map((p) => (
                <li key={p.id} className="flex items-center gap-3 pr-4">
                  <Link href={`/u/${p.handle}`} className="tap-row flex min-w-0 flex-1 items-center gap-3 py-3 pl-4">
                    <Avatar src={p.avatar_url} name={p.display_name} size={40} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1 text-[15px] font-bold"><span className="truncate">{p.display_name}</span><NameBadge p={p} size={16} lang={lang} /></span>
                      <span className="block truncate text-[13px] text-muted">@{p.handle}{p.bio ? ` · ${p.bio}` : ""}</span>
                    </span>
                  </Link>
                  {viewer?.id !== p.id && <FollowButton userId={p.id} initial={asked.has(p.id) ? "requested" : followed.has(p.id)} lang={lang} signedIn={Boolean(viewer)} />}
                </li>
              ))}
            </ul>
          </section>
        )}
        <HitSection title={fr ? "Démarches" : "Procedures"} hits={found.demarches} icon="clipboard" />
        <HitSection title={fr ? "Pharmacies de garde cette semaine" : "On-duty pharmacies this week"} hits={pharm} icon="cross" />
        <HitSection title={fr ? "Emplois et concours" : "Jobs and exams"} hits={jobs} icon="briefcase" />
        <HitSection title={fr ? "Bibliothèque" : "Library"} hits={found.library} icon="book" />
        <HitSection title={fr ? "Communes" : "Communes"} hits={found.communes} icon="pin" />
        <HitSection title={fr ? "Numéros utiles" : "Useful numbers"} hits={found.numbers} icon="phone" />
        {posts.length > 0 && <h2 className="border-t border-line px-4 pt-3 font-display text-[18px] font-bold">{fr ? "Publications" : "Posts"}</h2>}
        <Feed initial={posts} viewerId={viewer?.id ?? null} lang={lang} lowData={viewer?.low_data} empty={profiles.length || offs.length || anyStatic ? " " : t.explore.noResults} />
      </>
    );
  }

  // --- City view or default -----------------------------------------------------
  const [trends, cityPosts, officialsRes, suggested] = await Promise.all([
    trendsIn(cityId, 10).catch(() => [] as Trend[]),
    cityId ? fetchByCommune(supabase, cityId, viewer?.id ?? null) : Promise.resolve([]),
    cityId ? supabase.from("officials").select("*").eq("commune_id", cityId).limit(6) : supabase.from("officials").select("*").not("profile_id", "is", null).limit(6),
    // "Who to follow" lives in the right rail on wide screens; phones and tablets get it here.
    cityId
      ? Promise.resolve([] as Profile[])
      : viewer
        ? supabase.rpc("suggested_profiles", { lim: 4 }).then((r) => (r.data ?? []) as Profile[])
        : visitorSuggestions().catch(() => [] as Profile[]),
  ]);
  const suggestions = suggested.filter((p) => p.id !== viewer?.id);
  const officials = (officialsRes.data ?? []) as Official[];
  const cityName = cityId ? communeById.get(cityId)?.name : null;
  const show = cityId ? showcaseById.get(cityId) : null;
  const spot = !cityId ? showcases.filter((s) => s.featured && s.photos.length) : [];
  const pick = spot.length ? spot[Math.floor(Date.now() / 86_400_000) % spot.length] : null;
  const disc = show ?? pick;

  return (
    <>
      {header}
      {!cityId && <LiveRail viewer={viewer} lang={lang} />}
      {disc && (
        <Link href={`/decouvertes/${disc.slug}`} className="tap block border-b border-line px-4 py-3">
          <span className="relative flex h-[120px] items-end overflow-hidden rounded-2xl" style={{ background: coverTone(disc.district) }}>
            {disc.photos[0] && !viewer?.low_data && (
              <SmartImg fallback={null} src={photoSrc(disc.photos[0], 1080)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
            )}
            <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
            <span className="relative p-3 text-white">
              <span className="block text-[12px] font-semibold uppercase tracking-[0.08em] text-white/85">{lang === "fr" ? (show ? "Découvrir la commune" : "Commune à découvrir") : (show ? "Discover the commune" : "Commune to discover")}</span>
              <span className="block font-display text-[19px] font-bold leading-tight">{disc.name}</span>
              <span className="line-clamp-1 text-[13px] text-white/90">{taglineIn(disc.slug, disc.tagline, lang)}</span>
            </span>
          </span>
        </Link>
      )}
      {!cityId && (
        <Link href="/listes" className="tap-row flex items-center gap-3 border-b border-line px-4 py-3">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><I.people className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold">{lang === "fr" ? "Listes à suivre" : "Follow packs"}</span>
            <span className="block text-[13px] leading-snug text-muted">{lang === "fr" ? "Le Gouvernement, l'Assemblée, vos élus… en un geste" : "The Government, the Assembly, your officials… in one tap"}</span>
          </span>
        </Link>
      )}
      {!cityId && viewer && (
        <Link href="/notes" className="tap-row flex items-center gap-3 border-b border-line px-4 py-3">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-orange-soft text-orange"><I.check className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-bold">{lang === "fr" ? "Notes de contexte" : "Context notes"}</span>
            <span className="block text-[13px] leading-snug text-muted">{lang === "fr" ? "Aidez à vérifier les publications, en toute neutralité" : "Help check posts, neutrally"}</span>
          </span>
        </Link>
      )}
      <section className="border-b border-line">
        <h2 className="px-4 pt-3 font-display text-[19px] font-bold">{cityName ? `${t.explore.trendsIn} ${cityName}` : t.explore.trends}</h2>
        {trends.length === 0 ? (
          <>
            <p className="px-4 pb-1 pt-2 text-[14px] text-muted">{lang === "fr" ? "Aucune tendance pour l'instant. Ajoutez un #mot-clé à votre publication pour lancer la première. En attendant, l'essentiel du moment :" : "No trends here yet. Post with a #Hashtag to start the first one. Meanwhile, the essentials:"}</p>
            <ul className="pb-1">
              {usefulNow(cityId, lang).map((u) => (
                <li key={u.href}>
                  <Link href={u.href} className="tap-row flex items-center gap-3 px-4 py-2.5">
                    <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><u.Icon className="h-[18px] w-[18px]" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-bold">{u.title}</span>
                      <span className="block line-clamp-2 text-[13px] leading-snug text-muted">{u.sub}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ol>
            {trends.map((tr, i) => (
              <li key={tr.tag}>
                <Link href={`/t/${encodeURIComponent(tr.tag)}`} className="tap-row flex items-baseline gap-3 px-4 py-2.5">
                  <span className="w-5 text-[13px] tabular-nums text-muted">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-bold">#{tr.tag}</span>
                    <span className="block text-[13px] text-muted">{tr.posts_24h} {plural(tr.posts_24h, lang, lang === "fr" ? "publication" : "post", t.explore.posts)} · 24 h</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>

      {officials.length > 0 && (
        <section className="border-b border-line">
          <div className="flex items-baseline justify-between px-4 pt-3">
            <h2 className="font-display text-[19px] font-bold">{cityName ? `${t.explore.officials} · ${cityName}` : t.explore.officials}</h2>
            <Link href="/elus" className="text-action text-[14px]">{t.common.showMore}</Link>
          </div>
          <ul className="py-1">
            {officials.map((o) => (
              <li key={o.id}>
                <Link href={`/elus/${o.id}`} className="tap-row flex items-center gap-3 px-4 py-2.5">
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><I.landmark className="h-5 w-5" /></span>
                  <span className="min-w-0">
                    <span className="block line-clamp-2 text-[15px] font-bold leading-snug">{o.full_name}</span>
                    <span className="block line-clamp-2 text-[13px] leading-snug text-muted">{officialTitle(o.title, lang) ?? t.officials.mandates[o.mandate]}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {suggestions.length > 0 && (
        <section className="border-b border-line lg:hidden">
          <h2 className="px-4 pt-3 font-display text-[19px] font-bold">{t.explore.whoToFollow}</h2>
          <ul className="py-1">
            {suggestions.map((p) => (
              <li key={p.id} className="flex items-center gap-3 pr-4">
                <Link href={`/u/${p.handle}`} className="tap-row flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-4">
                  <Avatar src={p.avatar_url} name={p.display_name} size={40} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-[15px] font-bold"><span className="truncate">{p.display_name}</span><NameBadge p={p} size={16} lang={lang} /></span>
                    <span className="block truncate text-[13px] text-muted">@{p.handle}</span>
                  </span>
                </Link>
                <FollowButton userId={p.id} initial={false} lang={lang} signedIn={Boolean(viewer)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {cityId ? (
        <Feed key={cityId} initial={cityPosts} viewerId={viewer?.id ?? null} lang={lang} lowData={viewer?.low_data} loadMore={loadCommune.bind(null, cityId)} empty={lang === "fr" ? `Aucun post localisé à ${cityName} pour l'instant.` : `No posts tagged in ${cityName} yet.`} />
      ) : (
        <section className="px-4 py-4">
          <h2 className="font-display text-[19px] font-bold">{t.explore.byCity}</h2>
          <CityPicker
            label={t.explore.chooseCity}
            cities={[...communes].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((c) => ({ id: c.id, name: placeName(c.name, lang) }))}
          />
          {!viewer && <Empty>{lang === "fr" ? "Créez un compte pour suivre vos élus et participer." : "Create an account to follow your officials and take part."}</Empty>}
        </section>
      )}
    </>
  );
}
