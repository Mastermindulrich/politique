import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import { DocPage } from "../doc";
import { teensDoc } from "../docs-data";

export async function generateMetadata(): Promise<Metadata> {
  return (await getLang()) === "fr"
    ? { title: "Jeunes et parents", description: "POLITIQUE dès 16 ans : les protections des comptes de moins de 18 ans, et ce que les parents peuvent faire." }
    : { title: "Teens and parents", description: "POLITIQUE from 16: how accounts under 18 are protected, and what parents can do." };
}

/** What changes under 18, for members and for their parents (0036). */
export default async function TeensPage() {
  const lang = await getLang();
  return <DocPage doc={teensDoc[lang]} lang={lang} />;
}
