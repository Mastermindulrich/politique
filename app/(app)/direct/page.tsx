import type { Metadata } from "next";
import { LivesList } from "@/app/components/live/lives-list";
import { Tabs } from "@/app/components/shell/shell";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getLang()) === "fr" ? "En direct" : "Live" };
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
