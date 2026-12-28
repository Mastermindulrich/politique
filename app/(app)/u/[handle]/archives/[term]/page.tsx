import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Feed } from "@/app/components/feed";
import { PageHeader } from "@/app/components/shell/shell";
import { Avatar } from "@/app/components/ui/avatar";
import { I } from "@/app/components/ui/icons";
import { JsonLd } from "@/app/components/json-ld";
import { breadcrumbLd } from "@/lib/structured-data";
import { fetchArchive, termYears, type OfficeTerm } from "@/lib/data/posts";
import { loadArchive } from "@/lib/feed-actions";
import { getLang } from "@/lib/lang";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";
import { must } from "@/lib/must-read";

/**
 * An office account's archived term (migration 0034): the posts its previous holder made, kept
 * public and read-only, the way X keeps @POTUS's earlier posts on its archive account.
 */

async function load(handle: string, termId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(termId) || !/^[a-z0-9_]{3,20}$/i.test(handle)) return null;
  const supabase = await createClient();
  const [profileRes, termRes] = await Promise.all([
    supabase.from("profiles").select("*").eq("handle", handle.toLowerCase()).maybeSingle(),
    supabase.from("office_terms").select("id, holder_name, started_at, ended_at, posts_count, profile_id").eq("id", termId).maybeSingle(),
  ]);
  const p = must(profileRes, "profile").data as Profile | null;
  const tm = must(termRes, "term").data as (OfficeTerm & { profile_id: string | null }) | null;
  if (!p || !tm || tm.profile_id !== p.id) return null;
  return { supabase, profile: p, term: tm };
}

export async function generateMetadata({ params }: { params: Promise<{ handle: string; term: string }> }): Promise<Metadata> {
  const { handle, term } = await params;
  const fr = (await getLang()) === "fr";
  const got = await load(decodeURIComponent(handle), term).catch(() => null);
  if (!got) return { title: fr ? "Archives" : "Archives", robots: { index: false } };
  const { profile: p, term: tm } = got;
  const years = termYears(tm, fr ? "fr" : "en");
  const n = tm.posts_count;
  // Search engines show this under the title: say whose term it is, when, and how many posts.
  const description = fr
    ? `Archives du compte @${p.handle} (${p.display_name}) : ${n} publication${n > 1 ? "s" : ""} du mandat de ${tm.holder_name}, ${years}, conservées sur POLITIQUE.`
    : `Archive of @${p.handle} (${p.display_name}): ${n} post${n === 1 ? "" : "s"} from ${tm.holder_name}'s term, ${years}, kept on POLITIQUE.`;
  return {
    title: `${fr ? "Archives" : "Archives"} · ${p.display_name} · ${tm.holder_name}`,
    description,
    alternates: { canonical: `/u/${p.handle}/archives/${tm.id}` },
  };
}

export default async function ArchivePage({ params }: { params: Promise<{ handle: string; term: string }> }) {
  const { handle, term } = await params;
  const got = await load(decodeURIComponent(handle), term);
  if (!got) notFound();
  const { supabase, profile, term: tm } = got;
  const viewer = await getViewer();
  const lang = viewer?.lang ?? (await getLang());
  const fr = lang === "fr";
  const posts = await fetchArchive(supabase, tm.id, viewer?.id ?? null);
  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: "POLITIQUE", path: "/" },
          { name: profile.display_name, path: `/u/${profile.handle}` },
          { name: `${fr ? "Archives" : "Archives"} · ${tm.holder_name}`, path: `/u/${profile.handle}/archives/${tm.id}` },
        ])}
      />
      <PageHeader title={fr ? "Archives" : "Archives"} subtitle={`@${profile.handle}`} back={`/u/${profile.handle}`} />
      <div className="border-b border-line px-4 py-4">
        <div className="flex items-center gap-3">
          <Avatar src={profile.avatar_url} name={profile.display_name} size={48} />
          <div className="min-w-0">
            <p className="truncate text-[17px] font-bold">{profile.display_name}</p>
            <p className="truncate text-[14px] text-muted">
              {fr ? "Mandat de" : "Term of"} {tm.holder_name} · {termYears(tm, lang)}
            </p>
          </div>
        </div>
        <p className="mt-3 flex gap-2 rounded-2xl bg-paper px-3.5 py-3 text-[14px] leading-snug text-muted">
          <I.clock className="mt-0.5 h-4 w-4 flex-none" />
          {fr
            ? `Publications du titulaire précédent, conservées telles quelles. Le compte @${profile.handle} appartient à la fonction et a été confié au titulaire suivant.`
            : `The previous holder's posts, kept as they were. The @${profile.handle} account belongs to the office and was handed to the next holder.`}
        </p>
        <Link href={`/u/${profile.handle}`} className="mt-3 inline-block text-[14px] font-semibold text-green-deep hover:underline">
          {fr ? "Voir le compte aujourd'hui →" : "See the account today →"}
        </Link>
      </div>
      <Feed
        initial={posts}
        viewerId={viewer?.id ?? null}
        lang={lang}
        lowData={viewer?.low_data}
        isModerator={Boolean(viewer?.is_moderator || viewer?.is_admin)}
        loadMore={loadArchive.bind(null, tm.id)}
        empty={fr ? "Aucune publication dans ce mandat." : "No posts in this term."}
      />
    </>
  );
}
