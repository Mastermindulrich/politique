import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { getViewer } from "@/lib/supabase/server";
import { NewPackForm } from "./form";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Créer une liste" : "Make a pack", robots: { index: false } };
}

export default async function NewPackPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  return (
    <>
      <PageHeader title={viewer.lang === "fr" ? "Créer une liste" : "Make a pack"} back="/listes" />
      <NewPackForm lang={viewer.lang} />
    </>
  );
}
