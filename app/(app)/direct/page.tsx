import type { Metadata } from "next";
import { LivesList } from "@/app/components/live/lives-list";
import { Tabs } from "@/app/components/shell/shell";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return {
    title: fr ? "En direct" : "Live",
    description: fr
      ? "Les directs des élus, des mairies et des citoyens de Côte d'Ivoire : regardez, réagissez et posez vos questions en direct sur POLITIQUE."
      : "Live videos from officials, town halls and citizens of Côte d'Ivoire: watch, react and ask your questions live on POLITIQUE.",
  };
}

/** The Live tab: who is on air now, and the lives that just ended. Two tabs you can swipe between. */
export default async function LivePage({ searchParams }: { searchParams: Promise<{ fil?: string }> }) {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const recent = (await searchParams).fil === "termines";
  const fr = lang === "fr";
  return (
    <>
      <div data-tour="live-tabs" className="bar sticky top-0 z-30 border-b">
        <h1 className="px-4 pb-1 pt-3 font-display text-[22px] font-bold">{fr ? "En direct" : "Live"}</h1>
        <Tabs
          label={fr ? "Directs" : "Lives"}
          pager
          preview={!viewer?.low_data}
          items={[
            { href: "/direct", label: fr ? "Maintenant" : "Now", on: !recent },
            { href: "/direct?fil=termines", label: fr ? "Terminés" : "Ended", on: recent },
          ]}
        />
      </div>
      <LivesList viewer={viewer} lang={lang} which={recent ? "recent" : "now"} />
    </>
  );
}
