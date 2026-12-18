import type { Metadata } from "next";
import { SourceNote } from "@/app/components/everyday";
import { PageHeader } from "@/app/components/shell/shell";
import { I } from "@/app/components/ui/icons";
import { USEFUL_NUMBERS, telHref } from "@/lib/everyday";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return {
    title: fr ? "Numéros utiles" : "Useful numbers",
    description: fr
      ? "Numéros d'urgence en Côte d'Ivoire, à appeler d'un geste : SAMU 185, pompiers 180, police 100, 110, 111, 170, Protection civile, CIE 179, SODECI 175."
      : "Emergency numbers in Côte d'Ivoire, one tap to call: SAMU 185, fire brigade 180, police 100, 110, 111, 170, civil protection, CIE 179, SODECI 175.",
  };
}

const GROUPS = [
  { id: "urgence", fr: "Urgences (appel gratuit)", en: "Emergencies (free call)" },
  { id: "services", fr: "Eau et électricité", en: "Water and electricity" },
  { id: "droits", fr: "Droits et aide", en: "Rights and help" },
] as const;

/** Emergency and service numbers, each one tap to call and each with its official source. */
export default async function NumbersPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  return (
    <>
      <PageHeader title={fr ? "Numéros utiles" : "Useful numbers"} back="/ma-commune" />
      {GROUPS.map((g) => {
        const list = USEFUL_NUMBERS.filter((n) => n.group === g.id);
        if (!list.length) return null;
        return (
          <section key={g.id} className="border-b border-line">
            <h2 className="bg-paper/60 px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{g[lang]}</h2>
            <ul className="divide-y divide-line">
              {list.map((n) => (
                <li key={n.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-bold">{n.name[lang]}</span>
                    <span className="block text-[13px] text-muted">{n.what[lang]} · <a href={n.source} target="_blank" rel="noopener noreferrer" className="hover:underline">{fr ? "source" : "source"} ↗</a></span>
                  </span>
                  <span className="flex max-w-[62%] shrink-0 flex-wrap justify-end gap-1.5">
                    {n.numbers.map((num) => (
                      <a key={num} href={telHref(num)} className="btn-soft btn-sm whitespace-nowrap" aria-label={`${fr ? "Appeler" : "Call"} ${n.name[lang]} ${num}`}>
                        <I.phone className="h-4 w-4" /><span className="tabular-nums">{num}</span>
                      </a>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <SourceNote>{fr ? "Numéros vérifiés le 2 décembre 2026 sur les pages officielles indiquées. Un numéro ne répond pas ? Dites-le-nous en signalant un problème." : "Numbers checked on 2 December 2026 on the official pages shown. A number does not answer? Tell us by reporting a problem."}</SourceNote>
    </>
  );
}
