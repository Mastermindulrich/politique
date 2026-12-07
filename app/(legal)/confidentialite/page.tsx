import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { DocPage } from "../doc";
import { privacyDoc } from "../docs-data";

export async function generateMetadata(): Promise<Metadata> {
  return (await getLang()) === "fr"
    ? { title: "Confidentialité", description: "Quelles données POLITIQUE collecte, pourquoi, et pourquoi votre lieu de vote reste privé." }
    : { title: "Privacy", description: "What data POLITIQUE collects, why, and why your voting place stays private." };
}

export default async function PrivacyPage() {
  const lang = await getLang();
  return <DocPage doc={privacyDoc[lang]} lang={lang} />;
}
