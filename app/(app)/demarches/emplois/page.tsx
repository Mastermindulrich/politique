import type { Metadata } from "next";
import { PageHeader } from "@/app/components/shell/shell";
import { getLang } from "@/lib/lang";
import { getViewer } from "@/lib/supabase/server";
import { JobsBrowser } from "./browser";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Emplois et concours" : "Jobs and exams", description: fr ? "Offres d'emploi, concours, stages, formations et bourses en Côte d'Ivoire, avec leur source." : "Jobs, public exams, internships, training and scholarships in Côte d'Ivoire, with their source." };
}

/** Jobs, public exams, internships and training: indexed from job boards and posted by verified employers. */
export default async function JobsPage({ searchParams }: { searchParams: Promise<{ commune?: string; type?: string; q?: string; quand?: string; p?: string }> }) {
  const sp = await searchParams;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  return (
    <>
      <PageHeader title={lang === "fr" ? "Emplois et concours" : "Jobs and exams"} back="/demarches" />
      <JobsBrowser viewer={viewer} lang={lang} path="/demarches/emplois" sp={sp} />
    </>
  );
}
