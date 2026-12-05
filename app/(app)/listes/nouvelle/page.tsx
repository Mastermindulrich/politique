import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { getViewer } from "@/lib/supabase/server";
import { NewPackForm } from "./form";

export const metadata: Metadata = { title: "Créer une liste", robots: { index: false } };

export default async function NewPackPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion");
  return (
    <>
      <PageHeader title={viewer.lang === "fr" ? "Créer une liste" : "Make a pack"} back="/listes" />
      <NewPackForm lang={viewer.lang} />
    </>
  );
}
