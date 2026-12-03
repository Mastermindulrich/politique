export type Doc = { title: string; updated: string; intro: string; sections: { h: string; p?: string[]; ul?: string[] }[] };

/**
 * The body of a rules or policy document: one heading per section, short paragraphs, plain lists.
 * Kept apart from the page around it so the sign-up screen can show the same text in a sheet.
 */
export function DocBody({ doc }: { doc: Doc }) {
  return (
    <>
      <h1 className="font-display text-[32px] font-bold leading-tight sm:text-[38px]">{doc.title}</h1>
      <p className="mt-2 text-[14px] text-muted">{doc.updated}</p>
      <p className="mt-6 text-[17px] leading-relaxed">{doc.intro}</p>
      {doc.sections.map((s) => (
        <section key={s.h} className="mt-9">
          <h2 className="font-display text-[21px] font-bold">{s.h}</h2>
          {s.p?.map((p) => <p key={p} className="mt-3 text-[16px] leading-relaxed text-ink">{p}</p>)}
          {s.ul && (
            <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-[16px] leading-relaxed">
              {s.ul.map((li) => <li key={li}>{li}</li>)}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}
