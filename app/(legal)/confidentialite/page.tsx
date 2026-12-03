import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { DocPage } from "../doc";
import { privacyDoc } from "../docs-data";

export const metadata: Metadata = { title: "Confidentialité", description: "Quelles données POLITIQUE collecte, pourquoi, et pourquoi votre lieu de vote reste privé." };

export default async function PrivacyPage() {
  const lang = await getLang();
  return <DocPage doc={privacyDoc[lang]} lang={lang} />;
}
