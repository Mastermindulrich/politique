import Form from "next/form";
import Link from "next/link";
import { Empty } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { SmartImg } from "@/app/components/ui/smart-img";
import { coverTone, districts, fold, photoSrc, showcaseById, showcases, type Showcase } from "@/lib/communes";
import { taglineIn } from "@/lib/communes-en";
import { getMyPrivate } from "@/lib/data/people";
import type { Profile } from "@/lib/types";
// The pill row is shared with the other browse pages, where it lives.
import { Pills } from "@/app/(app)/explorer/pills";

const PIN = <I.pin className="absolute right-3 top-3 h-5 w-5 text-white/50" />;

/**
 * The cover of a commune: its first photo, or the colours of its district when it has none yet.
 * `first`: seen as the screen opens, so its photo is asked for before the dozens below it.
 */
function Cover({ s, lowData, first = false, className = "" }: { s: Showcase; lowData: boolean; first?: boolean; className?: string }) {
  const p = s.photos[0];
  return (
    <span className={`relative block overflow-hidden ${className}`} style={{ background: coverTone(s.district) }}>
      {p && !lowData ? (
        <SmartImg src={photoSrc(p, 640)} fallback={PIN} alt="" loading={first ? "eager" : "lazy"} fetchPriority={first ? "high" : "low"} decoding="async" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        PIN
      )}
      <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
    </span>
  );
}

function Card({ s, lowData, first, wide = false }: { s: Showcase; lowData: boolean; first?: boolean; wide?: boolean }) {
  return (
    <Link href={`/decouvertes/${s.slug}`} prefetch={false} className={`tap group relative block overflow-hidden rounded-2xl border border-line ${wide ? "w-[250px] flex-none snap-start" : ""}`}>
      <Cover s={s} lowData={lowData} first={first} className={wide ? "h-[190px]" : "h-[150px]"} />
      <span className="absolute inset-x-0 bottom-0 p-3 text-white">
        <span className="block truncate font-display text-[17px] font-bold leading-tight">{s.name}</span>
        <span className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-white/90">{s.tagline}</span>
      </span>
    </Link>
  );
}

/**
 * The commune showcase browser: search, districts, "your commune", spotlight and the full grid.
 * Shown on /decouvertes and as the "Découvertes" tab of the home feed (`fil` keeps the tab on
 * every search or district link).
 */
export async function DiscoveriesBrowser({ viewer, lang, path, fil, district: rawDistrict, q: rawQ }: { viewer: Profile | null; lang: "fr" | "en"; path: string; fil?: string; district?: string; q?: string }) {
  const fr = lang === "fr";
  const href = (params: Record<string, string>) => {
    const sp = new URLSearchParams({ ...(fil ? { fil } : {}), ...params });
    const s = sp.toString();
    return s ? `${path}?${s}` : path;
  };
  const lowData = Boolean(viewer?.low_data);
  const priv = viewer ? await getMyPrivate().catch(() => null) : null;
  // English readers get each commune's tagline in English; the rest of a page stays in French.
  const local = (s: Showcase): Showcase => (lang === "en" ? { ...s, tagline: taglineIn(s.slug, s.tagline, lang) } : s);
  const found = showcaseById.get(priv?.vote_commune_id ?? viewer?.shown_commune_id ?? -1);
  const mine = found && local(found);

  const district = districts.includes(rawDistrict ?? "") ? rawDistrict! : null;
  const q = fold((rawQ ?? "").trim().slice(0, 60));
  const list = showcases
    .map(local)
    .filter((s) => (!district || s.district === district) && (!q || fold(`${s.name} ${s.department} ${s.region} ${s.tagline}`).includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  const featured = showcases.filter((s) => s.featured && s.photos.length).map(local);
  const browsing = !district && !q;

  return (
    <>
      <div data-tour="discover" className="border-b border-line px-4 py-3.5">
        <p className="text-[14px] leading-relaxed text-muted">
          {fr
            ? "Ce que chaque commune a de spécial à offrir : ses sites, sa culture, ses saveurs, ses fêtes et ses produits. Les mairies présentes sur POLITIQUE y ajoutent leur touche personnelle."
            : "What makes each commune special: its sights, culture, flavours, festivals and products. Town halls on POLITIQUE add their personal touch. Commune pages are written in French."}
        </p>
        {/* A search that fetches the matching communes instead of reloading the document. */}
        <Form action={path} role="search" className="mt-3 flex gap-2">
          {fil && <input type="hidden" name="fil" value={fil} />}
          <label className="flex-1">
            <span className="sr-only">{fr ? "Chercher une commune" : "Search a commune"}</span>
            <input
              name="q"
              type="search"
              defaultValue={rawQ ?? ""}
              placeholder={fr ? "Commune ou région…" : "Commune or region…"}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              className="input h-11"
            />
          </label>
          {district && <input type="hidden" name="district" value={district} />}
          <button type="submit" className="btn-ghost h-11">OK</button>
        </Form>
        <Pills
          label={fr ? "Par district" : "By district"}
          className="-mx-4 mt-3 px-4 pb-0.5"
          items={[
            { href: href({}), label: fr ? "Tout le pays" : "Whole country", on: browsing },
            ...districts.map((d) => ({ href: href({ district: d }), label: d, on: district === d })),
          ]}
        />
      </div>

      {browsing && mine && (
        <section className="border-b border-line px-4 py-4">
          <h2 className="section-title">{fr ? "Votre commune" : "Your commune"}</h2>
          <Link href={`/decouvertes/${mine.slug}`} className="tap-row mt-3 flex items-center gap-3 card p-2.5">
            <Cover s={mine} lowData={lowData} first className="h-[72px] w-[96px] flex-none rounded-xl" />
            <span className="min-w-0">
              <span className="block font-display text-[17px] font-bold">{mine.name}</span>
              <span className="line-clamp-2 text-[13.5px] leading-snug text-muted">{mine.tagline}</span>
            </span>
          </Link>
        </section>
      )}

      {browsing && featured.length > 0 && (
        <section className="border-b border-line py-4">
          <h2 className="section-title px-4">{fr ? "À la une" : "In the spotlight"}</h2>
          <div className="no-scrollbar mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain scroll-px-4 px-4 pb-1">
            {featured.map((s, i) => <Card key={s.id} s={s} lowData={lowData} first={i < 2} wide />)}
          </div>
        </section>
      )}

      <section className="px-4 py-4">
        <h2 className="section-title">
          {district ?? (fr ? "Toutes les communes" : "All communes")}
          <span className="ml-2 text-[14px] font-medium text-muted">{list.length}</span>
        </h2>
        {list.length === 0 ? (
          <Empty>{fr ? "Aucune commune ne correspond à cette recherche." : "No commune matches this search."}</Empty>
        ) : (
          <ul className="mt-3 grid grid-cols-2 gap-3">
            {list.map((s, i) => <li key={s.id}><Card s={s} lowData={lowData} first={!browsing && i < 4} /></li>)}
          </ul>
        )}
      </section>
    </>
  );
}
