import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/app/components/shell/shell";
import { Avatar } from "@/app/components/ui/avatar";
import { BUILT_IN_PACKS, packText } from "@/lib/follow-packs";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";
import { must } from "@/lib/must-read";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return {
    title: fr ? "Listes à suivre" : "Follow packs",
    description: fr
      ? "Suivez en un geste le gouvernement, les députés, les sénateurs, les maires d'Abidjan ou les médias ivoiriens, et les listes créées par les membres."
      : "Follow the Ivorian government, MPs, senators, Abidjan's mayors or media in one tap, and the packs members make.",
    alternates: { canonical: "/listes" },
  };
}

type Person = { id: string; display_name: string; avatar_url: string | null };

/**
 * Follow packs: ready-made lists to follow in one tap (after Bluesky's starter packs). The
 * built-in ones come from POLITIQUE's own data; below them, the lists members made.
 */
export default async function PacksPage() {
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const supabase = await createClient();
  const keys = BUILT_IN_PACKS.filter((k) => k !== "mes-elus" || viewer);
  const [people, packsRes] = await Promise.all([
    Promise.all(keys.map(async (k) => ((await supabase.rpc("follow_pack_people", { pack: k })).data ?? []) as Person[])),
    supabase.from("follow_packs").select("id, title, description, created_by, created_at, follow_pack_members(count)").order("created_at", { ascending: false }).limit(30),
  ]);
  const packs = (must(packsRes, "lists").data ?? []) as { id: string; title: string; description: string | null; created_by: string; follow_pack_members: { count: number }[] }[];

  return (
    <>
      <PageHeader title={fr ? "Listes à suivre" : "Follow packs"} subtitle={fr ? "Suivez tout un groupe en un geste" : "Follow a whole group in one tap"} back="/explorer" />
      <ul>
        {keys.map((k, i) => {
          const { title, description } = packText(k, lang);
          const list = people[i];
          if (!list.length) return null;
          return (
            <li key={k}>
              <PackRow href={`/listes/${k}`} title={title} description={description} count={list.length} faces={list.slice(0, 4)} lang={lang} />
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-between border-y border-line px-4 py-3">
        <h2 className="font-display text-[19px] font-bold">{fr ? "Listes des membres" : "Members' packs"}</h2>
        {viewer && <Link href="/listes/nouvelle" className="btn-primary btn-sm">{fr ? "Créer une liste" : "Make a pack"}</Link>}
      </div>
      {packs.length === 0 ? (
        <p className="px-6 py-10 text-center text-[15px] text-muted">{fr ? "Aucune liste pour l'instant. Créez la première : vos journalistes, vos militants, les acteurs de votre quartier." : "No packs yet. Make the first one: your journalists, activists, the people of your neighbourhood."}</p>
      ) : (
        <ul>
          {packs.map((p) => (
            <li key={p.id}>
              <PackRow href={`/listes/${p.id}`} title={p.title} description={p.description ?? ""} count={p.follow_pack_members?.[0]?.count ?? 0} faces={[]} lang={lang} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PackRow({ href, title, description, count, faces, lang }: { href: string; title: string; description: string; count: number; faces: Person[]; lang: "fr" | "en" }) {
  return (
    <Link href={href} className="tap-row flex items-center gap-3.5 border-b border-line px-4 py-3.5">
      <span className="flex flex-none -space-x-3">
        {faces.length ? (
          faces.map((f) => (
            <span key={f.id} className="rounded-full ring-2 ring-card">
              <Avatar src={f.avatar_url} name={f.display_name} size={34} />
            </span>
          ))
        ) : (
          <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-green-soft text-[15px] font-bold text-green-deep">{title.slice(0, 1).toUpperCase()}</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-bold">{title}</span>
        {description && <span className="line-clamp-2 text-[13px] leading-snug text-muted">{description}</span>}
        <span className="mt-0.5 block text-[13px] font-semibold text-green-deep">{count} {lang === "fr" ? (count > 1 ? "comptes" : "compte") : count === 1 ? "account" : "accounts"}</span>
      </span>
    </Link>
  );
}
