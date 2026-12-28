import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FollowButton } from "@/app/components/follow-button";
import { Empty, PageHeader } from "@/app/components/shell/shell";
import { Avatar } from "@/app/components/ui/avatar";
import { NameBadge } from "@/app/components/ui/badge";
import { isBuiltInPack, packText } from "@/lib/follow-packs";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";
import { FollowAll, DeletePack } from "./pack-actions";
import { must } from "@/lib/must-read";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Liste à suivre" : "Follow pack" };
}

export default async function PackPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const builtIn = isBuiltInPack(id);
  if (!builtIn && !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const supabase = await createClient();

  let title = "";
  let description = "";
  let ownerId: string | null = null;
  let owner: { handle: string; display_name: string } | null = null;
  if (builtIn) {
    ({ title, description } = packText(id, lang));
  } else {
    const { data } = must(await supabase.from("follow_packs").select("title, description, created_by").eq("id", id).maybeSingle(), "list");
    if (!data) notFound();
    title = data.title;
    description = data.description ?? "";
    ownerId = data.created_by;
    const { data: o } = await supabase.from("profiles").select("handle, display_name").eq("id", data.created_by).maybeSingle();
    owner = o;
  }

  const { data: peopleData } = must(await supabase.rpc("follow_pack_people", { pack: id }), "people of the list");
  const people = (peopleData ?? []) as Profile[];
  const ids = people.map((p) => p.id);
  const [{ data: f }, { data: r }] = viewer && ids.length
    ? await Promise.all([
        supabase.from("follows").select("followee_id").eq("follower_id", viewer.id).in("followee_id", ids),
        supabase.from("follow_requests").select("followee_id").eq("follower_id", viewer.id).in("followee_id", ids),
      ])
    : [{ data: [] }, { data: [] }];
  const asked = new Set(((r ?? []) as { followee_id: string }[]).map((x) => x.followee_id));
  const following = new Set(((f ?? []) as { followee_id: string }[]).map((x) => x.followee_id));
  const left = people.filter((p) => !following.has(p.id) && !asked.has(p.id)).length;

  return (
    <>
      <PageHeader title={title} subtitle={`${people.length} ${fr ? "comptes" : "accounts"}`} back="/listes" />
      <div className="border-b border-line px-4 py-4">
        {description && <p className="text-[15px] leading-relaxed text-muted">{description}</p>}
        {owner && (
          <p className="mt-1 text-[13px] text-muted">
            {fr ? "Liste créée par " : "Pack made by "}
            <Link href={`/u/${owner.handle}`} className="font-semibold text-ink hover:underline">{owner.display_name}</Link>
          </p>
        )}
        <div className="mt-3 flex items-center gap-2">
          {people.length > 0 && <FollowAll pack={id} left={left} lang={lang} signedIn={Boolean(viewer)} />}
          {viewer && ownerId === viewer.id && <DeletePack id={id} lang={lang} />}
        </div>
      </div>
      {people.length === 0 ? (
        <Empty>{id === "mes-elus" ? (fr ? "Renseignez votre lieu de vote dans les paramètres pour retrouver vos élus." : "Set your voting place in settings to find your officials.") : fr ? "Personne dans cette liste pour l'instant." : "Nobody in this pack yet."}</Empty>
      ) : (
        <ul>
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3 border-b border-line px-4 py-3">
              <Link href={`/u/${p.handle}`} className="flex min-w-0 flex-1 items-center gap-3">
                <Avatar src={p.avatar_url} name={p.display_name} size={44} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1 text-[15px] font-bold"><span className="truncate">{p.display_name}</span><NameBadge p={p} lang={lang} /></span>
                  <span className="block truncate text-[14px] text-muted">@{p.handle}</span>
                  {p.bio && <span className="line-clamp-1 text-[13px] text-muted">{p.bio}</span>}
                </span>
              </Link>
              {viewer?.id !== p.id && <FollowButton userId={p.id} initial={asked.has(p.id) ? "requested" : following.has(p.id)} lang={lang} signedIn={Boolean(viewer)} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
