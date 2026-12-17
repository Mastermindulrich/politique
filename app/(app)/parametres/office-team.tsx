"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { haptic } from "@/lib/haptics";
import { RelTime } from "@/app/components/ui/rel-time";
import { canManage, roleLabel, type OfficeRole } from "@/lib/office-acting";
import { answerOfficeInvite, inviteOfficeMember, removeOfficeMember, setOfficeMemberRole } from "@/lib/office-actions";
import { useSafeTransition } from "@/lib/safe-transition";
import { Avatar } from "@/app/components/ui/avatar";
import { I } from "@/app/components/ui/icons";
import { useConfirm } from "@/app/components/ui/sheet";
import { goTo } from "@/app/components/shell/accounts";
import { openTour } from "@/lib/guide";
import { Group, GroupNote, GroupTitle, PanelIntro, StatusChip } from "./ui";

/**
 * The office accounts' team, X-style (migration 0034, Ulrich 2026-12-14). Two screens:
 *
 * - "Équipe du compte" (#equipe): for an office account's managers (its own login, the holder's
 *   personal account, the team's admins). Who is on the team, invitations, roles, what each one
 *   did as the office. Contributors see it read-only.
 * - "Comptes de fonction" (#fonctions): for any member, the offices they work for and the
 *   invitations waiting for an answer.
 */

export type TeamMember = {
  profile_id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  role: OfficeRole;
  accepted_at: string | null;
  invited_at: string | null;
  last_acted_at: string | null;
  invited_by_name: string | null;
};
export type TeamActivity = { id: number; action: string; ref_id: string | null; created_at: string; actor_id: string | null; actor_name: string | null; actor_handle: string | null; actor_avatar: string | null };
export type OfficeTeamData = {
  officialId: string;
  title: string;
  handle: string;
  /** How the person on this screen relates to the office. login: its own sign-in. */
  as: OfficeRole | "login";
  members: TeamMember[];
  activity: TeamActivity[];
};
export type MyOfficeRow = { official_id: string; title: string | null; handle: string; display_name: string; avatar_url: string | null; role: OfficeRole; accepted: boolean; invited_at: string | null };

const ERRORS: Record<string, [string, string]> = {
  member_not_found: ["Aucun compte avec ce nom d'utilisateur.", "No account with that username."],
  already_invited: ["Cette personne est déjà dans l'équipe ou invitée.", "This person is already on the team or invited."],
  already_holder: ["C'est déjà le titulaire du compte.", "That's already the office holder."],
  is_office_account: ["Un compte de fonction ne peut pas rejoindre une équipe.", "An office account can't join a team."],
  team_full: ["L'équipe compte déjà 25 personnes.", "The team already has 25 people."],
  forbidden: ["Vous n'avez pas ce droit sur ce compte.", "You don't have that right on this account."],
};
const errorText = (e: string, fr: boolean) => (ERRORS[e] ?? ["Ça n'a pas marché, réessayez.", "That didn't work, try again."])[fr ? 0 : 1];

/** What a line of the team's log says. */
function said(action: string, fr: boolean): string {
  const [table, op] = action.split(":");
  const t: Record<string, [string, string]> = {
    "posts:insert": ["a publié", "posted"],
    "posts:update": ["a modifié une publication", "edited a post"],
    "posts:delete": ["a supprimé une publication", "deleted a post"],
    "messages:insert": ["a envoyé un message", "sent a message"],
    "commune_showcases:insert": ["a écrit le mot de la mairie", "wrote the town hall's word"],
    "commune_showcases:update": ["a modifié le mot de la mairie", "edited the town hall's word"],
    "interpellations:update": ["a répondu à une interpellation", "answered a public question"],
    "promises:insert": ["a ajouté un engagement", "added a commitment"],
    "promises:update": ["a mis à jour un engagement", "updated a commitment"],
    "promise_updates:insert": ["a donné des nouvelles d'un engagement", "posted a commitment update"],
    "permanences:insert": ["a programmé une permanence", "scheduled a live session"],
    "permanences:update": ["a mis à jour une permanence", "updated a live session"],
    "propositions:update": ["a répondu à une proposition", "answered a proposal"],
    "team:invite": ["a invité un membre", "invited a member"],
    "team:join": ["a rejoint l'équipe", "joined the team"],
    "team:decline": ["a décliné l'invitation", "declined the invitation"],
    "team:remove": ["a retiré un membre", "removed a member"],
    "team:leave": ["a quitté l'équipe", "left the team"],
    handover: ["a fait la passation du compte", "handed the office over"],
  };
  const key = op && t[`${table}:${op}`] ? `${table}:${op}` : table === "team" && op === "role" ? "" : action;
  if (table === "team" && op === "role") return fr ? "a changé un rôle" : "changed a role";
  return (t[key] ?? [fr ? "a agi pour le compte" : "acted for the account", "acted for the account"])[fr ? 0 : 1];
}

function RoleChip({ role, fr }: { role: OfficeRole; fr: boolean }) {
  return <StatusChip tone={role === "contributeur" ? "muted" : "green"}>{roleLabel(role, fr)}</StatusChip>;
}

/** The roles, said once, plainly. */
export function RolesNote({ fr }: { fr: boolean }) {
  return (
    <div className="mx-4 mt-3 grid gap-2 rounded-2xl bg-paper p-3.5 text-[13px] leading-snug" data-tour="team-roles">
      <p>
        <b>{fr ? "Contributeur" : "Contributor"}</b> · {fr ? "publie et répond au nom du compte, écrit le mot de la mairie, répond aux interpellations, tient les engagements et les permanences, lit et envoie les messages." : "posts and replies as the account, writes the town hall's word, answers public questions, keeps commitments and surgeries up to date, reads and sends messages."}
      </p>
      <p>
        <b>{fr ? "Administrateur" : "Admin"}</b> · {fr ? "tout ce que fait un contributeur, plus : inviter et retirer des membres, changer les rôles, modifier le nom, la bio et les photos du compte." : "everything a contributor does, plus: invite and remove members, change roles, edit the account's name, bio and pictures."}
      </p>
      <p>
        <b>{fr ? "Réservé au compte lui-même" : "Only the account itself"}</b> · {fr ? "l'adresse de connexion, le nom d'utilisateur, le lieu de vote, les notifications et la suppression du compte. Personne dans l'équipe n'en a besoin, ni du code de connexion." : "its sign-in address, username, voting place, notifications and closing the account. Nobody on the team needs them, nor the sign-in code."}
      </p>
    </div>
  );
}

export function OfficeTeam({ data, lang }: { data: OfficeTeamData; lang: "fr" | "en" }) {
  const fr = lang === "fr";
  const router = useRouter();
  const ask = useConfirm();
  const manager = data.as === "login" || canManage(data.as);
  const [handle, setHandle] = useState("");
  const [role, setRole] = useState<OfficeRole>("contributeur");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useSafeTransition();
  const accepted = data.members.filter((m) => m.accepted_at);
  const waiting = data.members.filter((m) => !m.accepted_at);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (r.ok) {
        haptic("success");
        setMsg({ ok: true, text: done });
        router.refresh();
      } else {
        haptic("error");
        setMsg({ ok: false, text: errorText(r.error ?? "", fr) });
      }
    });

  return (
    <div data-tour="team">
      <PanelIntro>
        {fr
          ? `Votre équipe agit pour @${data.handle} avec ses propres comptes, comme sur X. Personne n'a besoin du code de connexion du compte, et un membre retiré perd l'accès à l'instant.`
          : `Your team acts for @${data.handle} with their own accounts, as on X. Nobody needs the account's sign-in code, and a removed member loses access at once.`}
      </PanelIntro>

      <GroupTitle>{fr ? `Équipe (${accepted.length})` : `Team (${accepted.length})`}</GroupTitle>
      <Group>
        {accepted.length === 0 && <p className="px-4 py-3.5 text-[14px] text-muted">{fr ? "Personne pour l'instant. Invitez vos collaborateurs ci-dessous." : "Nobody yet. Invite your staff below."}</p>}
        {accepted.map((m) => (
          <div key={m.profile_id} className="flex items-center gap-3 px-4 py-3">
            <Avatar src={m.avatar_url} name={m.display_name} size={40} />
            <div className="min-w-0 flex-1">
              <Link href={`/u/${m.handle}`} className="block truncate text-[15px] font-semibold">{m.display_name}</Link>
              <p className="truncate text-[13px] text-muted">
                @{m.handle}
                {m.last_acted_at ? <> · {fr ? "actif" : "active"} <RelTime iso={m.last_acted_at} lang={lang} /></> : ""}
              </p>
            </div>
            <RoleChip role={m.role} fr={fr} />
            {manager && m.role !== "titulaire" && (
              <MemberMenu
                fr={fr}
                role={m.role}
                busy={pending}
                onRole={(r) => run(() => setOfficeMemberRole(data.officialId, m.profile_id, r), fr ? "Rôle changé." : "Role changed.")}
                onRemove={async () => {
                  const ok = await ask({
                    title: fr ? `Retirer ${m.display_name} ?` : `Remove ${m.display_name}?`,
                    body: fr ? "Son accès au compte s'arrête tout de suite. Ce qu'il a publié reste." : "Their access to the account stops at once. What they posted stays.",
                    confirm: fr ? "Retirer" : "Remove",
                    danger: true,
                  });
                  if (ok) run(() => removeOfficeMember(data.officialId, m.profile_id), fr ? "Membre retiré." : "Member removed.");
                }}
              />
            )}
          </div>
        ))}
      </Group>

      {waiting.length > 0 && (
        <>
          <GroupTitle>{fr ? "Invitations envoyées" : "Invitations sent"}</GroupTitle>
          <Group>
            {waiting.map((m) => (
              <div key={m.profile_id} className="flex items-center gap-3 px-4 py-3">
                <Avatar src={m.avatar_url} name={m.display_name} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold">{m.display_name}</p>
                  <p className="truncate text-[13px] text-muted">
                    {roleLabel(m.role, fr)} · {fr ? "en attente" : "waiting"}
                    {m.invited_at ? <> · <RelTime iso={m.invited_at} lang={lang} /></> : ""}
                  </p>
                </div>
                {manager && (
                  <button type="button" disabled={pending} onClick={() => run(() => removeOfficeMember(data.officialId, m.profile_id), fr ? "Invitation annulée." : "Invitation cancelled.")} className="btn-ghost btn-sm">
                    {fr ? "Annuler" : "Cancel"}
                  </button>
                )}
              </div>
            ))}
          </Group>
        </>
      )}

      {manager ? (
        <>
          <GroupTitle>{fr ? "Inviter un collaborateur" : "Invite a team member"}</GroupTitle>
          <form
            data-tour="team-invite"
            className="mx-4 flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!handle.trim()) return;
              run(async () => {
                const r = await inviteOfficeMember(data.officialId, handle, role);
                if (r.ok) setHandle("");
                return r;
              }, fr ? "Invitation envoyée. La personne l'accepte depuis son propre compte." : "Invitation sent. They accept it from their own account.");
            }}
          >
            <label>
              <span className="label">{fr ? "Son nom d'utilisateur" : "Their username"}</span>
              <span className="relative block">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[16px] text-muted">@</span>
                <input className="input !pl-9" value={handle} onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))} autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={30} placeholder={fr ? "nom_utilisateur" : "username"} enterKeyHint="send" />
              </span>
            </label>
            <fieldset className="grid grid-cols-2 gap-2">
              <legend className="label">{fr ? "Rôle" : "Role"}</legend>
              {(["contributeur", "admin"] as const).map((r) => (
                <label key={r} className={`flex h-11 cursor-pointer items-center justify-center rounded-2xl border text-[14px] font-semibold ${role === r ? "border-green bg-green-soft text-green-deep" : "border-line bg-card"}`}>
                  <input type="radio" name="team-role" className="sr-only" checked={role === r} onChange={() => setRole(r)} />
                  {roleLabel(r, fr)}
                </label>
              ))}
            </fieldset>
            <button type="submit" className="btn-primary h-11" disabled={pending || !handle.trim()}>{fr ? "Envoyer l'invitation" : "Send the invitation"}</button>
          </form>
          <GroupNote>{fr ? "La personne doit déjà avoir un compte POLITIQUE. Elle reçoit une notification et accepte depuis son propre compte." : "They need a POLITIQUE account already. They get a notification and accept from their own account."}</GroupNote>
        </>
      ) : (
        <GroupNote>{fr ? "Seuls les administrateurs de l'équipe et le titulaire invitent ou retirent des membres." : "Only the team's admins and the office holder invite or remove members."}</GroupNote>
      )}
      {msg && <p role="status" className={`mx-4 mt-3 rounded-2xl px-4 py-3 text-[14px] font-medium ${msg.ok ? "bg-green-soft text-green-deep" : "bg-orange-soft text-orange"}`}>{msg.text}</p>}

      <GroupTitle>{fr ? "Les rôles" : "Roles"}</GroupTitle>
      <RolesNote fr={fr} />

      <GroupTitle>{fr ? "Journal de l'équipe" : "Team log"}</GroupTitle>
      <Group>
        <div data-tour="team-log">
          {data.activity.length === 0 && <p className="px-4 py-3.5 text-[14px] text-muted">{fr ? "Ce que chaque membre fait au nom du compte s'affichera ici." : "What each member does as the account will show here."}</p>}
          {data.activity.slice(0, 40).map((a) => (
            <div key={a.id} className="flex items-center gap-3 px-4 py-2.5">
              <Avatar src={a.actor_avatar} name={a.actor_name ?? "?"} size={28} />
              <p className="min-w-0 flex-1 text-[14px] leading-snug">
                <b>{a.actor_name ?? (fr ? "Compte supprimé" : "Deleted account")}</b> {said(a.action, fr)}
              </p>
              <span className="flex-none text-[12px] text-muted"><RelTime iso={a.created_at} lang={lang} /></span>
            </div>
          ))}
        </div>
      </Group>
      <GroupNote>{fr ? "Visible par l'équipe seulement. Le public voit le compte, jamais qui a tenu la plume." : "Only the team sees it. The public sees the account, never who held the pen."}</GroupNote>
    </div>
  );
}

function MemberMenu({ fr, role, busy, onRole, onRemove }: { fr: boolean; role: OfficeRole; busy: boolean; onRole: (r: OfficeRole) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative">
      <button type="button" disabled={busy} onClick={() => setOpen((v) => !v)} aria-label={fr ? "Options du membre" : "Member options"} className="tap flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-paper">
        <I.more className="h-5 w-5" />
      </button>
      {open && (
        <>
          <button type="button" aria-hidden="true" tabIndex={-1} className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
          <span className="card absolute right-0 top-10 z-50 flex w-[220px] flex-col p-1.5 shadow-xl">
            <button type="button" className="tap-row rounded-xl px-3 py-2.5 text-left text-[14px] font-medium" onClick={() => { setOpen(false); onRole(role === "admin" ? "contributeur" : "admin"); }}>
              {role === "admin" ? (fr ? "Passer contributeur" : "Make contributor") : fr ? "Passer administrateur" : "Make admin"}
            </button>
            <button type="button" className="tap-row rounded-xl px-3 py-2.5 text-left text-[14px] font-medium text-orange" onClick={() => { setOpen(false); onRemove(); }}>
              {fr ? "Retirer de l'équipe" : "Remove from the team"}
            </button>
          </span>
        </>
      )}
    </span>
  );
}

/** A member's side: invitations to answer, and the offices they work for. */
export function MyOfficesPanel({ offices, lang, current }: { offices: MyOfficeRow[]; lang: "fr" | "en"; current: string | null }) {
  const fr = lang === "fr";
  const router = useRouter();
  const ask = useConfirm();
  const [pending, start] = useSafeTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const invites = offices.filter((o) => !o.accepted);
  const mine = offices.filter((o) => o.accepted);

  const answer = (o: MyOfficeRow, yes: boolean) =>
    start(async () => {
      const r = await answerOfficeInvite(o.official_id, yes);
      haptic(r.ok ? "success" : "error");
      router.refresh();
      // Just joined: the team's guide straight away (how to switch, what to do, what stays theirs).
      if (r.ok && yes) window.setTimeout(() => openTour({ variant: o.role === "titulaire" ? "office" : "team", officialId: o.official_id }), 700);
    });

  return (
    <div data-tour="my-offices">
      <PanelIntro>
        {fr
          ? "Les comptes de fonction (mairie, ministère, assemblée…) pour lesquels vous travaillez. Vous y agissez avec votre propre compte : votre compte personnel reste à vous, séparé."
          : "The office accounts (town hall, ministry, assembly…) you work for. You act on them with your own account: your personal account stays yours, separate."}
      </PanelIntro>

      {invites.length > 0 && (
        <>
          <GroupTitle>{fr ? "Invitations" : "Invitations"}</GroupTitle>
          <Group>
            {invites.map((o) => (
              <div key={o.official_id} className="px-4 py-3.5" data-tour="office-invite">
                <div className="flex items-center gap-3">
                  <Avatar src={o.avatar_url} name={o.display_name} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">{o.title || o.display_name}</p>
                    <p className="truncate text-[13px] text-muted">
                      @{o.handle} · {fr ? "vous invite comme" : "invites you as"} {roleLabel(o.role, fr).toLowerCase()}
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button" className="btn-ghost h-10" disabled={pending} onClick={() => answer(o, false)}>{fr ? "Refuser" : "Decline"}</button>
                  <button type="button" className="btn-primary h-10" disabled={pending} onClick={() => answer(o, true)}>{fr ? "Accepter" : "Accept"}</button>
                </div>
              </div>
            ))}
          </Group>
          <GroupNote>{fr ? "N'acceptez que si vous travaillez vraiment pour ce compte. Tout ce que vous ferez en son nom apparaît dans le journal de son équipe." : "Only accept if you really work for this account. Everything you do as it shows in its team log."}</GroupNote>
        </>
      )}

      <GroupTitle>{fr ? "Vos comptes de fonction" : "Your office accounts"}</GroupTitle>
      <Group>
        {mine.length === 0 && <p className="px-4 py-3.5 text-[14px] text-muted">{fr ? "Aucun pour l'instant. Le titulaire d'un compte (ou un administrateur de son équipe) vous invite par votre nom d'utilisateur." : "None yet. An account's holder (or an admin of its team) invites you by your username."}</p>}
        {mine.map((o) => (
          <div key={o.official_id} className="flex items-center gap-3 px-4 py-3">
            <Avatar src={o.avatar_url} name={o.display_name} size={44} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold">{o.title || o.display_name}</p>
              <p className="truncate text-[13px] text-muted">@{o.handle} · {roleLabel(o.role, fr)}</p>
            </div>
            {current === o.official_id ? (
              <StatusChip tone="green">{fr ? "En cours" : "Active"}</StatusChip>
            ) : (
              <button
                type="button"
                className="btn-primary btn-sm"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy(o.official_id);
                  if (!(await goTo(o.official_id))) setBusy(null);
                }}
              >
                {busy === o.official_id ? "…" : fr ? "Agir pour ce compte" : "Act for it"}
              </button>
            )}
            {o.role !== "titulaire" && (
              <button
                type="button"
                className="tap flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-paper"
                aria-label={fr ? "Quitter l'équipe" : "Leave the team"}
                title={fr ? "Quitter l'équipe" : "Leave the team"}
                onClick={async () => {
                  const ok = await ask({ title: fr ? `Quitter l'équipe de ${o.title || o.display_name} ?` : `Leave ${o.title || o.display_name}'s team?`, body: fr ? "Vous ne pourrez plus agir pour ce compte, sauf nouvelle invitation." : "You will no longer be able to act for this account, unless invited again.", confirm: fr ? "Quitter" : "Leave", danger: true });
                  if (!ok) return;
                  start(async () => {
                    const r = await removeOfficeMember(o.official_id, "self");
                    haptic(r.ok ? "success" : "error");
                    router.refresh();
                  });
                }}
              >
                <I.logout className="h-5 w-5" />
              </button>
            )}
          </div>
        ))}
      </Group>
      <GroupNote>
        {fr
          ? "Pour publier au nom du compte, ouvrez le menu (votre photo) et choisissez-le sous « Changer de compte ». Une bande verte en haut de l'écran vous rappelle pour qui vous agissez ; « Mon compte » vous ramène à votre compte personnel."
          : "To post as the account, open the menu (your picture) and pick it under “Switch account”. A green strip at the top of the screen reminds you who you are acting for; “My account” takes you back to your personal account."}
      </GroupNote>
    </div>
  );
}
