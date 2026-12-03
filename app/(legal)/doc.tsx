import { site } from "@/lib/content";
import { DocBody, type Doc } from "./doc-body";

export type { Doc };

/** A rules or policy document as its own page, with the address to write to at the end. */
export function DocPage({ doc, lang }: { doc: Doc; lang: "fr" | "en" }) {
  return (
    <article>
      <DocBody doc={doc} />
      {site.contact && (
        <section className="mt-9 rounded-2xl bg-paper px-5 py-4 text-[15px] leading-relaxed">
          <b>{lang === "fr" ? "Nous écrire" : "Contact us"}</b>
          <br />
          <a href={`mailto:${site.contact}`} className="font-semibold text-green-deep hover:underline">{site.contact}</a>
        </section>
      )}
    </article>
  );
}
