import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { fetchAuthors } from "@/lib/data/people";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";
import { RequestList } from "./request-list";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getLang()) === "fr" ? "Demandes d'abonnement" : "Follow requests", robots: { index: false } };
}

/** People who asked to follow a protected account (0036), newest first. */
export default async function FollowRequestsPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1&next=/abonnes/demandes");
  const lang = viewer.lang;
  const fr = lang === "fr";
  const supabase = await createClient();
  const { data, error } = await supabase.from("follow_requests").select("follower_id").eq("followee_id", viewer.id).order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error(`follow requests: ${error.message}`);
  const ids = ((data ?? []) as { follower_id: string }[]).map((r) => r.follower_id);
  const people = await fetchAuthors(supabase, ids);
  const list = ids.map((id) => people.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  return (
    <>
      <PageHeader title={fr ? "Demandes d'abonnement" : "Follow requests"} back="/parametres#confidentialite" />
      {list.length ? (
        <RequestList lang={lang} people={list} />
      ) : (
        <Empty>{fr ? "Aucune demande en attente." : "No requests waiting."}</Empty>
      )}
    </>
  );
}
