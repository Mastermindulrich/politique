import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { DocPage } from "../doc";
import { rulesDoc } from "../docs-data";

export async function generateMetadata(): Promise<Metadata> {
  return (await getLang()) === "fr"
    ? { title: "Règles de la communauté", description: "Les règles du débat sur POLITIQUE : respect, faits, pas de haine ni d'usurpation." }
    : { title: "Community rules", description: "The rules of debate on POLITIQUE: respect, facts, no hate and no impersonation." };
}

export default async function RulesPage() {
  const lang = await getLang();
  return <DocPage doc={rulesDoc[lang]} lang={lang} />;
}
