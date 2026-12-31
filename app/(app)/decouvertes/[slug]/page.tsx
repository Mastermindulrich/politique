import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { OfficialCard } from "@/app/components/official-card";
import { PageHeader } from "@/app/components/shell/shell";
import { ShowcaseForm } from "@/app/components/showcase-form";
import { I } from "@/app/components/ui/icons";
import { SmartImg } from "@/app/components/ui/smart-img";
import { coverTone, formatPopulation, KINDS, photoSrc, photoUrl, showcaseBySlug, type Photo, type TownHallShowcase } from "@/lib/communes";
import { site } from "@/lib/content";
import { attachProfiles } from "@/lib/data/people";
import { formatDate } from "@/lib/i18n";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Official } from "@/lib/types";
import { JsonLd } from "@/app/components/json-ld";
import { breadcrumbLd, placeLd } from "@/lib/structured-data";
import { JumpLink, MapLink, ShareLink } from "./links";
import { productIn, taglineIn } from "@/lib/communes-en";
import { clipDescription } from "@/lib/meta-text";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const s = showcaseBySlug.get((await params).slug);
  const fr = (await getLang()) === "fr";
  if (!s) return { title: fr ? "Découvertes" : "Discover" };
  const cover = s.photos[0];
  return {
    title: `${s.name} · ${fr ? "Découvertes" : "Discover"}`,
    description: fr ? clipDescription(`${s.tagline}. ${s.intro}`) : taglineIn(s.slug, s.tagline, "en"),
    openGraph: { title: fr ? `Découvrir ${s.name}` : `Discover ${s.name}`, description: fr ? s.tagline : taglineIn(s.slug, s.tagline, "en"), ...(cover ? { images: [{ url: photoUrl(cover, 960) }] } : {}) },
  };
}

/** In place of a photo its site no longer gives. */
const NoPhoto = ({ className }: { className: string }) => (
  <span className={`flex w-full items-center justify-center bg-paper text-muted ${className}`}>
    <I.image className="h-5 w-5 opacity-50" />
  </span>
);

/** Author and licence of a photo, as Wikimedia Commons and the free licences require. */
function Credit({ p, className = "", lang = "fr" }: { p: Photo; className?: string; lang?: "fr" | "en" }) {
  return (
    <span className={`text-[11.5px] leading-snug text-muted ${className}`}>
      {lang === "fr" ? "Photo : " : "Photo: "}
      <a href={p.page} target="_blank" rel="noopener noreferrer" className="underline decoration-line underline-offset-2 hover:text-ink">{p.artist || "Wikimedia Commons"}</a>
      {p.license ? ` · ${p.license}` : ""}
    </span>
  );
}

export default async function CommuneShowcasePage({ params }: { params: Promise<{ slug: string }> }) {
  const s = showcaseBySlug.get((await params).slug);
  if (!s) notFound();
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const lowData = Boolean(viewer?.low_data);
  const supabase = await createClient();

  const [hallRes, offRes, mayorRes] = await Promise.all([
    supabase.from("commune_showcases").select("*").eq("commune_id", s.id).maybeSingle(),
    supabase.from("officials").select("*").eq("commune_id", s.id).order("mandate").limit(8),
    // The mayor's office on its own: the list above stops at 8 and must not decide who may edit.
    supabase.from("officials").select("profile_id, personal_profile_id").eq("commune_id", s.id).eq("mandate", "maire"),
  ]);
  // Until the table exists (migration 0011) the page simply shows the editorial content.
  const hallReady = !hallRes.error;
  const hall = (hallRes.data ?? null) as TownHallShowcase | null;
  const officials = await attachProfiles(supabase, (offRes.data ?? []) as Official[]);
  const mayors = (mayorRes.data ?? []) as Pick<Official, "profile_id" | "personal_profile_id">[];
  const canEdit = hallReady && Boolean(viewer && (viewer.is_admin || viewer.is_owner || mayors.some((m) => m.profile_id === viewer.id || m.personal_profile_id === viewer.id)));
  const hasHall = Boolean(hall && (hall.message || hall.event_title || hall.website));

  const cover = s.photos[0];
  const tagline = hall?.tagline || taglineIn(s.slug, s.tagline, lang);
  const url = `${site.origin}/decouvertes/${s.slug}`;
  const share = `${s.name} : ${tagline} ${url}`;

  return (
    <>
      <JsonLd data={[breadcrumbLd([{ name: "POLITIQUE", path: "/" }, { name: fr ? "Découvertes" : "Discover", path: "/decouvertes" }, { name: s.name, path: `/decouvertes/${s.slug}` }]), placeLd(s, cover ? photoUrl(cover, 960) : undefined)]} />
      <PageHeader title={s.name} subtitle={fr ? "Découvertes" : "Discoveries"} back="/decouvertes" />

      {/* Cover */}
      <div className="relative" style={{ background: coverTone(s.district) }}>
        <div className="relative aspect-[16/10] w-full sm:aspect-[16/9]">
          {cover && !lowData && (
            <SmartImg src={photoSrc(cover, 1080)} fallback={null} alt={cover.caption ?? s.name} fetchPriority="high" className="absolute inset-0 h-full w-full object-cover" />
          )}
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
          {s.photos.length > 1 && !lowData && (
            <JumpLink to="photos" className="absolute right-3 top-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-black/55 px-3 py-1.5 text-[13px] font-semibold text-white backdrop-blur hover:bg-black/70">
              <I.image className="h-4 w-4" /> {s.photos.length} photos
            </JumpLink>
          )}
          <div className="absolute inset-x-0 bottom-0 p-4 text-white">
            <p className="flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-[0.08em] text-white/85">
              <I.pin className="h-3.5 w-3.5" /> {s.department === s.name ? s.region : `${s.department} · ${s.region}`}
            </p>
            <h2 className="mt-1 font-display text-[30px] font-bold leading-[1.05] tracking-[-0.01em]">{s.name}</h2>
            <p className="mt-1.5 max-w-[460px] text-[15.5px] font-medium leading-snug text-white/95">{tagline}</p>
          </div>
        </div>
      </div>
      {cover && !lowData && <p className="px-4 pt-1.5"><Credit p={cover} lang={lang} /></p>}
      {s.photos.length > 2 && !lowData && (
        <ul className="no-scrollbar mt-2 flex snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain scroll-px-4 px-4">
          {s.photos.slice(1, 9).map((p) => (
            <li key={p.file} className="flex-none snap-start">
              <JumpLink to="photos" className="block h-[74px] w-[104px] overflow-hidden rounded-xl border border-line">
                <SmartImg src={photoSrc(p, 330)} fallback={<NoPhoto className="h-full" />} alt={p.caption ?? s.name} loading="lazy" decoding="async" className="h-full w-full object-cover" />
              </JumpLink>
            </li>
          ))}
        </ul>
      )}

      {/* Facts and actions */}
      <div className="border-b border-line px-4 pb-4 pt-3">
        <div className="flex flex-wrap gap-2">
          {s.population && <span className="chip bg-paper text-ink"><I.people className="h-3.5 w-3.5" /> {formatPopulation(s.population.value, lang)} {fr ? "habitants" : "inhabitants"} ({s.population.year})</span>}
          <span className="chip bg-paper text-ink"><I.globe className="h-3.5 w-3.5" /> {fr ? "District" : "District"} {s.district}</span>
          {hall?.tagline && <span className="chip bg-green-soft text-green-deep"><I.check className="h-3.5 w-3.5" /> {fr ? "Page personnalisée par la mairie" : "Personalised by the town hall"}</span>}
        </div>
        <p className="mt-3 text-[15.5px] leading-relaxed">{s.intro}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href={`/explorer?ville=${s.id}`} className="btn-primary btn-sm">{fr ? `Publications à ${s.name}` : `Posts in ${s.name}`}</Link>
          <Link href={`/idees?commune=${s.id}`} className="btn-ghost btn-sm"><I.bulb className="h-4 w-4" /> {fr ? "Boîte à idées" : "Idea box"}</Link>
          <ShareLink text={share} className="btn-ghost btn-sm"><I.whatsapp className="h-4 w-4" /> {fr ? "Partager" : "Share"}</ShareLink>
        </div>
      </div>

      {/* Key facts */}
      {(s.facts.length > 0 || s.coords) && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "En bref" : "At a glance"}</h2>
          <dl className="mt-3 grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl bg-paper/70 px-3.5 py-3">
              <dt className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted">{fr ? "Région" : "Region"}</dt>
              <dd className="mt-0.5 text-[14.5px] font-semibold leading-snug">{s.region}</dd>
            </div>
            {s.department !== s.name && (
              <div className="rounded-2xl bg-paper/70 px-3.5 py-3">
                <dt className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted">{fr ? "Département" : "Department"}</dt>
                <dd className="mt-0.5 text-[14.5px] font-semibold leading-snug">{s.department}</dd>
              </div>
            )}
            {s.facts.map((f) => (
              <div key={f.l} className={`rounded-2xl bg-paper/70 px-3.5 py-3 ${f.v.length > 34 ? "col-span-2" : ""}`}>
                <dt className="text-[12px] font-semibold uppercase tracking-[0.05em] text-muted">{f.l}</dt>
                <dd className="mt-0.5 text-[14.5px] font-semibold leading-snug">{f.v}</dd>
              </div>
            ))}
          </dl>
          {s.coords && (
            <MapLink lat={s.coords.lat} lon={s.coords.lon} name={s.name} className="text-action mt-3 gap-1.5 text-[14px]">
              <I.pin className="h-4 w-4" /> {fr ? "Voir sur la carte" : "See on the map"}
            </MapLink>
          )}
        </section>
      )}

      {/* Strengths */}
      {s.assets.length > 0 && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "Ses atouts" : "Its strengths"}</h2>
          <ul className="mt-3 flex flex-col gap-2.5">
            {s.assets.map((a) => (
              <li key={a} className="flex items-start gap-2.5 text-[15px] leading-snug">
                <span className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep"><I.check className="h-3.5 w-3.5" /></span>
                <span>{a}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* The town hall's own words */}
      {(hasHall || canEdit) && (
        <section data-tour="town-hall" className="border-b border-line bg-green-soft/30 px-4 py-4">
          <h2 className="section-title flex items-center gap-2"><I.landmark className="h-5 w-5 text-green-deep" /> {fr ? "Le mot de la mairie" : "A word from the town hall"}</h2>
          {hall?.message && <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed">{hall.message}</p>}
          {hall?.event_title && (
            <div className="mt-3 flex items-start gap-3 card p-3.5">
              <I.calendar className="mt-0.5 h-5 w-5 flex-none text-orange" />
              <div className="min-w-0">
                <p className="text-[15px] font-bold leading-snug">{hall.event_title}</p>
                {hall.event_date && <p className="text-[13px] font-semibold text-orange">{formatDate(hall.event_date, lang)}</p>}
                {hall.event_text && <p className="mt-1 text-[14px] leading-snug text-muted">{hall.event_text}</p>}
              </div>
            </div>
          )}
          {hall?.website && (
            <a href={hall.website} target="_blank" rel="noopener noreferrer nofollow" className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-semibold text-green-deep hover:underline">
              <I.globe className="h-4 w-4" /> {hall.website.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "")}
            </a>
          )}
          {!hasHall && <p className="mt-2 text-[14px] leading-relaxed text-muted">{fr ? "Ajoutez votre mot d'accueil, votre prochain événement et le site de la mairie." : "Add your welcome word, your next event and the town hall website."}</p>}
          {canEdit && <div className="mt-3"><ShowcaseForm communeId={s.id} name={s.name} initial={hall} lang={lang} /></div>}
        </section>
      )}

      {/* History and identity */}
      {s.story.length > 0 && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "Histoire et identité" : "History and identity"}</h2>
          <div className="mt-2 flex flex-col gap-2.5 text-[15px] leading-relaxed">
            {s.story.map((t) => <p key={t.slice(0, 40)}>{t}</p>)}
          </div>
        </section>
      )}

      {/* What the commune has to offer */}
      {s.highlights.length > 0 && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? `Ce que ${s.name} a de spécial` : `What makes ${s.name} special`}</h2>
          <ul className="mt-3 flex flex-col gap-3">
            {s.highlights.map((h) => {
              const p = h.photo !== undefined ? s.photos[h.photo] : undefined;
              return (
                <li key={h.t} className="overflow-hidden rounded-2xl border border-line">
                  {p && !lowData && (
                    <SmartImg src={photoSrc(p, 1080)} fallback={null} alt={p.caption ?? h.t} loading="lazy" decoding="async" className="aspect-[16/9] w-full object-cover" />
                  )}
                  <div className="p-3.5">
                    <span className={`chip ${KINDS[h.k].tone}`}>{KINDS[h.k][lang]}</span>
                    <h3 className="mt-1.5 font-display text-[17px] font-bold leading-snug">{h.t}</h3>
                    <p className="mt-1 text-[14.5px] leading-relaxed text-muted">{h.d}</p>
                    {p && !lowData && <Credit p={p} lang={lang} className="mt-2 block" />}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {s.products.length > 0 && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "Produits et savoir-faire" : "Products and know-how"}</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {s.products.map((p) => <li key={p} className="rounded-full border border-line bg-paper/60 px-3.5 py-1.5 text-[14px] font-semibold">{productIn(p, lang)}</li>)}
          </ul>
        </section>
      )}

      {s.events.length > 0 && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "Les rendez-vous" : "Dates to remember"}</h2>
          <ul className="mt-3 flex flex-col gap-3">
            {s.events.map((e) => (
              <li key={e.t} className="flex items-start gap-3">
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-orange-soft text-orange"><I.calendar className="h-5 w-5" /></span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-bold leading-snug">{e.t}</span>
                  <span className="block text-[13px] font-semibold text-orange">{e.when}</span>
                  <span className="mt-0.5 block text-[14px] leading-snug text-muted">{e.d}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.people.length > 0 && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "Ils sont d'ici" : "Notable people"}</h2>
          <ul className="mt-3 flex flex-col gap-3">
            {s.people.map((w) => (
              <li key={w.n} className="flex items-start gap-3">
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-paper font-display text-[15px] font-bold text-green-deep">{w.n.replace(/^(Le |La )/, "").slice(0, 1)}</span>
                <span className="min-w-0">
                  {w.u ? (
                    <a href={w.u} target="_blank" rel="noopener noreferrer" className="block text-[15px] font-bold leading-snug hover:underline">{w.n}</a>
                  ) : (
                    <span className="block text-[15px] font-bold leading-snug">{w.n}</span>
                  )}
                  <span className="mt-0.5 block text-[14px] leading-snug text-muted">{w.d}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.photos.length > 1 && !lowData && (
        <section id="photos" className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "En images" : "In pictures"}</h2>
          <ul className="mt-3 grid grid-cols-2 gap-3">
            {s.photos.map((p) => (
              <li key={p.file} className="min-w-0">
                <a href={p.page} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl border border-line">
                  <SmartImg src={photoSrc(p, 640)} fallback={<NoPhoto className="aspect-[4/3]" />} alt={p.caption ?? s.name} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover transition-transform duration-300 hover:scale-[1.03]" />
                </a>
                {p.caption && <p className="mt-1.5 text-[13px] font-medium leading-snug">{p.caption}</p>}
                <Credit p={p} lang={lang} className="block" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Who runs the commune */}
      <section className="border-b border-line">
        <div className="flex items-baseline justify-between px-4 pt-4">
          <h2 className="section-title">{fr ? `Les élus de ${s.name}` : `${s.name}'s officials`}</h2>
          <Link href={`/elus?q=${encodeURIComponent(s.name)}`} className="text-action text-[14px]">{fr ? "Voir plus" : "Show more"}</Link>
        </div>
        {officials.length === 0 ? (
          <p className="px-4 py-4 text-[14px] text-muted">{fr ? "Les élus de cette commune apparaîtront ici." : "This commune's officials will appear here."}</p>
        ) : (
          <ul className="mt-1">{officials.map((o) => <li key={o.id}><OfficialCard o={o} lang={lang} /></li>)}</ul>
        )}
      </section>

      {!hasHall && !canEdit && (
        <section className="border-b border-line px-4 py-4">
          <div className="rounded-2xl bg-paper px-4 py-3.5">
            <h2 className="font-display text-[16px] font-bold">{fr ? `Vous représentez la mairie de ${s.name} ?` : `Do you represent ${s.name}'s town hall?`}</h2>
            <p className="mt-1 text-[14px] leading-relaxed text-muted">
              {fr
                ? "Le maire dont le compte est certifié peut ajouter ici son mot d'accueil, le prochain événement de la commune et son site officiel."
                : "A mayor with a verified account can add a welcome word, the commune's next event and its official website here."}
            </p>
            <Link href={viewer ? "/parametres#verification" : "/inscription"} className="text-action mt-2 text-[14px]">{fr ? "Faire certifier mon compte" : "Get my account verified"}</Link>
          </div>
        </section>
      )}

      <section className="px-4 py-4">
        <h2 className="text-[13px] font-bold uppercase tracking-[0.06em] text-muted">Sources</h2>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
          {s.sources.map((x) => (
            <li key={x.u}><a href={x.u} target="_blank" rel="noopener noreferrer" className="text-muted underline decoration-line underline-offset-2 hover:text-ink">{x.l}</a></li>
          ))}
        </ul>
        <p className="mt-3 text-[12.5px] leading-relaxed text-muted">
          {fr
            ? "Présentation rédigée par POLITIQUE à partir de sources publiques. Les photos viennent de Wikimedia Commons et d\u2019autres banques d\u2019images libres, et restent la propriété de leurs auteurs."
            : "Presentation written by POLITIQUE from public sources (in French). Photos come from Wikimedia Commons and other free image libraries, and remain the property of their authors."}
        </p>
      </section>
    </>
  );
}
