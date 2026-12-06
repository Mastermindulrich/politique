import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { communeSlug, showcaseById, showcases } from "@/lib/communes";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";
import { DiscoveriesBrowser } from "./browser";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Découvertes" : "Discoveries", description: fr ? "La vitrine de chaque commune de Côte d'Ivoire : sites à visiter, culture, saveurs, fêtes et produits du terroir." : "The showcase of every commune in Côte d'Ivoire: sights, culture, flavours, festivals and local products." };
}

export default async function DiscoveriesPage({ searchParams }: { searchParams: Promise<{ commune?: string; district?: string; q?: string }> }) {
  const { commune, district, q } = await searchParams;
  if (commune && showcaseById.has(Number(commune))) redirect(`/decouvertes/${communeSlug(Number(commune))}`);
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  return (
    <>
      <PageHeader title={fr ? "Découvertes" : "Discoveries"} subtitle={fr ? `${showcases.length} communes, chacune sa vitrine` : `${showcases.length} communes, each with its showcase`} />
      <DiscoveriesBrowser viewer={viewer} lang={lang} path="/decouvertes" district={district} q={q} />
    </>
  );
}
