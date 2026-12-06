import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { social } from "@/lib/i18n-social";
import { getViewer } from "@/lib/supabase/server";
import { PeoplePicker } from "./people-picker";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Nouveau message" : "New message" };
}

export default async function NewMessagePage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  return (
    <>
      <PageHeader title={social(viewer.lang).messages.new} back="/messages" />
      <PeoplePicker lang={viewer.lang} />
    </>
  );
}
