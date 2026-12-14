import type { Metadata } from "next";
import { fileSize } from "@/lib/i18n";
import Link from "next/link";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { getLang } from "@/lib/lang";
import { CATEGORY_LABEL, EDITION_NOTICE, builtEditions, library, libraryById, upcoming, type LibraryCategory } from "@/lib/library";
import { getViewer } from "@/lib/supabase/server";
import { LibraryPicker } from "./picker";
import { EDITION_NOTICE_EN, UPCOMING_EN, libraryIn } from "@/lib/library-en";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Bibliothèque de l'État" : "State library", description: fr ? "La Constitution, les lois et les codes de la Côte d'Ivoire, à lire en ligne et à télécharger, avec le lien vers chaque texte officiel." : "The Constitution, laws and codes of Côte d'Ivoire, to read online and download, with a link to each official text." };
}

const ORDER: LibraryCategory[] = ["institutions", "collectivites", "elections", "codes", "famille"];

export default async function LibraryPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const built = builtEditions.editions as Record<string, { pages: number; bytes: number; articles: number }>;
  const shelf = library.map((e) => libraryIn(e, lang));
  const editions = shelf.filter((e) => e.edition && built[e.id]);
  const constitution = libraryIn(libraryById.get("constitution")!, lang);
  const cBuilt = built.constitution;

  return (
    <>
      <PageHeader title={fr ? "Bibliothèque" : "Library"} notHeading />
      <section className="px-4 pb-4 pt-4">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-orange">{fr ? "Bibliothèque de l'État" : "State library"}</p>
        <h1 className="mt-1 font-display text-[26px] font-bold leading-tight">{fr ? "Vos droits, vos lois" : "Your rights, your laws"}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted">
          {fr
            ? "La Constitution et les grands textes du pays, à lire en ligne et à télécharger, avec le lien vers chaque texte officiel."
            : "The Constitution and the country's main laws, to read online and download, with a link to each official text."}
        </p>
      </section>

      {/* The Constitution: the main document of the library. */}
      <section data-tour="library" className="px-4 pb-5">
        <div className="relative overflow-hidden rounded-[20px] bg-ink p-5 text-bg">
          <span className="absolute inset-x-0 top-0 flex h-[5px]"><span className="flex-1 bg-orange" /><span className="flex-1 bg-white" /><span className="flex-1 bg-green" /></span>
          <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.18em] opacity-70">{fr ? "La loi fondamentale" : "The fundamental law"}</p>
          <h2 className="mt-1 font-display text-[24px] font-bold leading-tight">{fr ? "Constitution de la République de Côte d'Ivoire" : "Constitution of Côte d'Ivoire"}</h2>
          <p className="mt-1.5 text-[13px] leading-snug opacity-70">{constitution.reference}</p>
          <p className="mt-3 text-[15px] leading-relaxed opacity-90">{fr ? "Tout part d'elle : vos droits et vos devoirs, l'élection du Président, le Parlement, la justice, les régions et les communes." : "Everything starts here: your rights and duties, the election of the President, Parliament, justice, regions and communes."}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/bibliotheque/constitution" className="inline-flex items-center rounded-full bg-bg px-4 py-2 text-[14px] font-bold text-ink">{fr ? "Lire la Constitution" : "Read the Constitution"}</Link>
            {cBuilt && (
              <a href="/bibliotheque/constitution.pdf" download className="inline-flex items-center gap-1.5 rounded-full border border-white/30 px-4 py-2 text-[14px] font-semibold">
                <I.download className="h-4 w-4" />PDF · {fileSize(cBuilt.bytes, lang)}
              </a>
            )}
          </div>
        </div>
      </section>

      {/* Laws and codes */}
      <section id="lois" className="border-t border-line px-4 pb-1 pt-5">
        <h2 className="section-title">{fr ? "Lois et codes" : "Laws and codes"}</h2>
        <p className="mt-1 text-[14px] leading-snug text-muted">{fr ? "Chaque texte renvoie à sa source ; les éditions POLITIQUE se lisent en ligne et se téléchargent, une par une ou toutes ensemble." : "Each text links its source; POLITIQUE editions can be read online and downloaded, one by one or all together."}</p>
        {editions.length > 0 && (
          <a href="/bibliotheque/politique-bibliotheque.zip" download className="btn-primary mt-3 inline-flex !h-auto min-h-12 max-w-full items-center gap-2 whitespace-normal py-2.5 text-left">
            <I.download className="h-[18px] w-[18px]" />
            {fr ? "Tout télécharger" : "Download everything"} <span className="font-normal opacity-80">· ZIP, {fileSize(builtEditions.archive.bytes, lang)}</span>
          </a>
        )}
      </section>

      {editions.length > 1 && (
        <LibraryPicker lang={lang} items={editions.map((e) => ({ id: e.id, title: e.title, short: e.short, bytes: built[e.id].bytes, pages: built[e.id].pages }))} />
      )}

      {ORDER.map((cat) => {
        const items = shelf.filter((e) => e.category === cat);
        if (!items.length) return null;
        return (
          <section key={cat} className="border-b border-line">
            <h3 className="px-4 pb-1 pt-5 text-[13px] font-bold uppercase tracking-[0.12em] text-muted">{CATEGORY_LABEL[cat][lang]}</h3>
            <ul>
              {items.map((e) => {
                const b = built[e.id];
                return (
                  <li key={e.id} className="px-4 py-3">
                    <div className="card flex gap-4 p-4">
                      <Link href={`/bibliotheque/${e.id}`} aria-hidden="true" tabIndex={-1} className={`relative flex h-[104px] w-[74px] flex-none flex-col justify-between overflow-hidden rounded-[6px] p-2 shadow-sm ${b ? "bg-ink text-bg" : "border border-line bg-paper text-muted"}`}>
                        <span className="absolute inset-x-0 top-0 flex h-[3px]"><span className="flex-1 bg-orange" /><span className="flex-1 bg-white" /><span className="flex-1 bg-green" /></span>
                        <span className="mt-1 text-[7px] font-bold tracking-[0.16em]">POLITIQUE</span>
                        <span className="font-display text-[11px] font-bold leading-[1.1]">{e.short}</span>
                      </Link>
                      <div className="min-w-0 flex-1">
                        <Link href={`/bibliotheque/${e.id}`} className="block text-[16px] font-bold leading-snug hover:underline">{e.title}</Link>
                        <p className="mt-0.5 text-[13px] leading-snug text-muted">{e.reference}</p>
                        <p className="mt-1.5 line-clamp-2 text-[14px] leading-snug">{e.summary}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {b ? (
                            <>
                              <Link href={`/bibliotheque/${e.id}`} className="btn-dark btn-sm">{fr ? "Lire" : "Read"}</Link>
                              <a href={`/bibliotheque/${e.id}.pdf`} download className="btn-ghost btn-sm inline-flex items-center gap-1.5"><I.download className="h-4 w-4" />PDF · {fileSize(b.bytes, lang)}</a>
                            </>
                          ) : (
                            <span className="chip whitespace-normal bg-paper text-muted">{fr ? "Édition POLITIQUE en préparation" : "POLITIQUE edition in preparation"}</span>
                          )}
                          <a href={e.officialUrl} target="_blank" rel="noopener noreferrer" className="text-action text-[13px]">{e.transcription ? (fr ? "Source du texte" : "Text source") : fr ? "Texte officiel" : "Official text"} ↗</a>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section className="border-b border-line px-4 py-5">
        <h3 className="text-[13px] font-bold uppercase tracking-[0.12em] text-muted">{fr ? "Bientôt dans la bibliothèque" : "Coming to the library"}</h3>
        <ul className="mt-2 flex flex-wrap gap-2">{(fr ? upcoming : UPCOMING_EN).map((u) => <li key={u} className="rounded-full border border-line px-3.5 py-1.5 text-[14px] font-semibold leading-snug">{u}</li>)}</ul>
      </section>

      <p className="px-4 py-5 text-[12px] leading-relaxed text-muted">{fr ? EDITION_NOTICE : EDITION_NOTICE_EN}</p>
    </>
  );
}
