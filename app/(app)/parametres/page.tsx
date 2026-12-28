import type { Metadata } from "next";
import { readAll } from "@/lib/supabase/read-all";
import { getLang } from "@/lib/lang";
import type { OfficeOption } from "./settings-forms";
import { redirect } from "next/navigation";
import { fetchAuthors, getMyPrivate } from "@/lib/data/people";
import { must } from "@/lib/must-read";
import { createClient, createOwnClient, getMyOffices, getViewer } from "@/lib/supabase/server";
import type { OfficeRole } from "@/lib/office-acting";
import type { OfficeTeamData, TeamActivity, TeamMember } from "./office-team";
import type { AccountType, VerificationRequest } from "@/lib/types";
import { toPrefs, type Prefs } from "@/lib/notify";
import { isTeen } from "@/lib/age";
import { phoneLoginEnabled } from "@/lib/sms";
import { enabledProviders } from "@/lib/oauth-config";
import { SettingsView } from "./settings-view";
import type { VisibilityReport } from "./under-the-hood";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Paramètres" : "Settings", robots: { index: false } };
}

/**
 * Members' settings, laid out the way people know from their phone and from X: a short list of
 * topics, each opening its own screen. Members get the usual controls for a social app (profile,
 * account and sign-in, privacy, blocked accounts, notifications, display) and no more.
 */
export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ badge?: string; fonction?: string; lien?: string }> }) {
  const { badge, fonction, lien } = await searchParams;
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1");
  const supabase = await createClient();

  const [priv, userRes, verifRes, officialsRes, blocksRes, mutesRes, notifRes, wordsRes, hoodRes, reqRes] = await Promise.all([
    getMyPrivate(),
    supabase.auth.getUser(),
    supabase.from("verification_requests").select("*").eq("user_id", viewer.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    readAll((from, to) => supabase.from("officials").select("id, full_name, mandate, title, institution, profile_id, personal_profile_id, vacant").order("institution").order("rank").order("full_name").order("id").range(from, to), { max: 10_000 }),
    supabase.from("blocks").select("blocked_id").eq("blocker_id", viewer.id).limit(200),
    supabase.from("mutes").select("muted_id").eq("muter_id", viewer.id).limit(200),
    supabase.from("notification_prefs").select("*").eq("user_id", viewer.id).maybeSingle(),
    supabase.from("muted_words").select("word").eq("user_id", viewer.id).order("created_at", { ascending: false }).limit(200),
    supabase.rpc("my_visibility_report"),
    supabase.from("follow_requests").select("follower_id", { count: "exact", head: true }).eq("followee_id", viewer.id),
  ]);
  // Settings drawn as "off" or "nobody blocked" because the read failed would be believed, then saved.
  must(verifRes, "badge request");
  must(blocksRes, "blocked accounts");
  must(mutesRes, "muted accounts");
  must(notifRes, "notification settings");
  must(wordsRes, "muted words");
  // Office accounts (0034): the offices this member works for, and the teams they can see.
  const own = await createOwnClient();
  const [offices, loginRes] = await Promise.all([
    getMyOffices(),
    viewer.acting ? Promise.resolve({ data: [] }) : own.from("officials").select("id, title, full_name").eq("profile_id", viewer.id),
  ]);
  const teamsOf: { id: string; title: string; handle: string; as: OfficeRole | "login" }[] = viewer.acting
    ? [{ id: viewer.acting.officialId, title: viewer.acting.title, handle: viewer.handle, as: viewer.acting.role }]
    : [
        ...((loginRes.data ?? []) as { id: string; title: string | null; full_name: string }[]).map((o) => ({ id: o.id, title: o.title || o.full_name, handle: viewer.handle, as: "login" as const })),
        ...offices.filter((o) => o.accepted && (o.role === "titulaire" || o.role === "admin")).map((o) => ({ id: o.official_id, title: o.title || o.display_name, handle: o.handle, as: o.role })),
      ];
  const teams: OfficeTeamData[] = await Promise.all(
    teamsOf.map(async (o) => {
      const [m, a] = await Promise.all([own.rpc("office_team", { oid: o.id }), own.rpc("office_activity", { oid: o.id, lim: 60 })]);
      return { officialId: o.id, title: o.title, handle: o.handle, as: o.as, members: (m.data ?? []) as TeamMember[], activity: (a.data ?? []) as TeamActivity[] };
    }),
  );

  const notifPrefs: Prefs = toPrefs(notifRes.data as Partial<Prefs> | null);
  const blockedIds = ((blocksRes.data ?? []) as { blocked_id: string }[]).map((r) => r.blocked_id);
  const mutedIds = ((mutesRes.data ?? []) as { muted_id: string }[]).map((r) => r.muted_id);
  const people = await fetchAuthors(supabase, [...blockedIds, ...mutedIds]);
  const pick = (ids: string[]) => ids.map((id) => people.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p)).map((p) => ({ id: p.id, handle: p.handle, display_name: p.display_name, avatar_url: p.avatar_url }));
  const request = (verifRes.data as VerificationRequest | null) ?? null;
  const wanted: AccountType = badge === "institution" || badge === "media" ? badge : "elu";
  return (
    <SettingsView
      viewer={viewer}
      email={userRes.data.user?.email ?? ""}
      phone={userRes.data.user?.phone || null}
      phoneOn={phoneLoginEnabled()}
      oauth={enabledProviders()}
      identities={(userRes.data.user?.identities ?? []).map((i) => ({ provider: i.provider, email: typeof i.identity_data?.email === "string" ? i.identity_data.email : null }))}
      canDelete={Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY)}
      votingPlace={{
        vote_region_id: priv?.vote_region_id ?? null,
        vote_department_id: priv?.vote_department_id ?? null,
        vote_commune_id: priv?.vote_commune_id ?? null,
        vote_locality: priv?.vote_locality ?? "",
        is_registered_voter: priv?.is_registered_voter ?? true,
      }}
      birthDate={priv?.birth_date ?? null}
      teen={isTeen(priv)}
      dmPolicy={priv?.dm_policy ?? "everyone"}
      requests={reqRes.count ?? 0}
      request={request}
      officials={(officialsRes.data ?? []) as OfficeOption[]}
      wanted={wanted}
      fonction={fonction}
      lien={lien}
      blocked={pick(blockedIds)}
      muted={pick(mutedIds)}
      notifPrefs={notifPrefs}
      mutedWords={((wordsRes.data ?? []) as { word: string }[]).map((w) => w.word)}
      visibility={(hoodRes.data as VisibilityReport) ?? null}
      offices={offices}
      teams={teams}
    />
  );
}
