import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { DocPage } from "../doc";
import { rulesDoc } from "../docs-data";

export const metadata: Metadata = { title: "Règles de la communauté", description: "Les règles du débat sur POLITIQUE : respect, faits, pas de haine ni d'usurpation." };

export default async function RulesPage() {
  const lang = await getLang();
  return <DocPage doc={rulesDoc[lang]} lang={lang} />;
}
