import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/app/components/shell/shell";
import { getViewer } from "@/lib/supabase/server";
import { ShareInto } from "./share-into";

export const metadata: Metadata = { title: "Partager", robots: { index: false } };

/**
 * Where other apps share into POLITIQUE when it is installed from the browser (the manifest's
 * share_target, app/manifest.ts), and where any link can be handed to: /partager?url=…&text=….
 * The member chooses, as on WhatsApp: send it privately to chats and groups, or post it.
 * The phone apps do the same in their own share sheets (mobile/ios PolitiqueShare, Android ShareActivity).
 */
export default async function SharePage({ searchParams }: { searchParams: Promise<{ title?: string; text?: string; url?: string }> }) {
  const p = await searchParams;
  const one = (v: unknown) => (typeof v === "string" ? v : "").trim().slice(0, 2000);
  const title = one(p.title);
  const text = one(p.text);
  const url = one(p.url);
  const viewer = await getViewer();
  if (!viewer) {
    const back = `/partager?${new URLSearchParams({ ...(title ? { title } : {}), ...(text ? { text } : {}), ...(url ? { url } : {}) }).toString()}`;
    redirect(`/connexion?next=${encodeURIComponent(back)}`);
  }
  // Apps fill these in differently: the same link often comes as text and as url.
  const parts: string[] = [];
  for (const v of [text, /^https?:\/\//i.test(url) ? url : ""]) if (v && !parts.some((x) => x.includes(v))) parts.push(v);
  const fr = viewer.lang === "fr";
  return (
    <>
      <PageHeader title={fr ? "Partager" : "Share"} back="/accueil" phoneBack />
      <ShareInto lang={viewer.lang} title={title} body={parts.join("\n").slice(0, 2000)} />
    </>
  );
}
