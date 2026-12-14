import { t as dict } from "@/lib/i18n";
import type { Profile } from "@/lib/types";
import { canManage, roleLabel, type Acting } from "@/lib/office-acting";
import { Avatar } from "@/app/components/ui/avatar";
import { I } from "@/app/components/ui/icons";
import { PageHeader } from "@/app/components/shell/shell";
import { ProfileForm } from "./settings-forms";
import { SettingsApp, type Panel } from "./settings-app";
import { Chevron, Group, GroupNote, GroupTitle, InfoRow, LinkRow, PanelIntro, StatusChip } from "./ui";
import { GuideRows, type GuideTour } from "./guide-rows";
import { BackToMine } from "./back-to-mine";

const ic = "h-[20px] w-[20px]";

/**
 * Settings while a member works for an office account: the team, the account's public profile
 * (admins and the holder), help. The account's sign-in, voting place, notifications and closing
 * stay with the office's own login (the database refuses them too, migration 0034).
 */
export function ActingSettings({ viewer, acting, lang, teamPanels, teamCount, tours }: { viewer: Profile; acting: Acting; lang: "fr" | "en"; teamPanels: Panel[]; teamCount: number; tours: GuideTour[] }) {
  const fr = lang === "fr";
  const t = dict(lang);
  const editor = canManage(acting.role);

  const index = (
    <div className="pb-10">
      <PageHeader title={t.settings.title} back="/accueil" backLabel={t.common.back} />
      <div className="px-4 pt-4">
        <div className="card flex items-center gap-3.5 px-4 py-3.5">
          <Avatar src={viewer.avatar_url} name={viewer.display_name} size={56} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[17px] font-bold leading-tight">{viewer.display_name}</span>
            <span className="block truncate text-[14px] text-muted">@{viewer.handle}</span>
            <span className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
              {fr ? "Vous :" : "You:"} <b className="text-ink">{acting.by.display_name}</b> <StatusChip tone={acting.role === "contributeur" ? "muted" : "green"}>{roleLabel(acting.role, fr)}</StatusChip>
            </span>
          </span>
        </div>
      </div>

      <GroupTitle>{fr ? "Ce compte de fonction" : "This office account"}</GroupTitle>
      <Group>
        {editor ? (
          <LinkRow href="#profil" icon={I.user({ className: ic })} title={fr ? "Profil public du compte" : "Account's public profile"} help={fr ? "Nom, bio, photos, site" : "Name, bio, pictures, website"} />
        ) : (
          <InfoRow icon={I.user({ className: ic })} title={fr ? "Profil public du compte" : "Account's public profile"} help={fr ? "Modifié par les administrateurs de l'équipe" : "Edited by the team's admins"} />
        )}
        <LinkRow href="#equipe" icon={I.people({ className: ic })} title={fr ? "Équipe du compte" : "Account team"} help={fr ? "Membres, rôles, journal" : "Members, roles, log"} value={teamCount > 0 ? String(teamCount) : undefined} />
      </Group>
      <GroupNote>
        {fr
          ? "La connexion, le lieu de vote, les notifications et la suppression du compte restent au compte lui-même. Vos propres réglages (langue, thème) restent les vôtres."
          : "Sign-in, voting place, notifications and closing the account stay with the account itself. Your own settings (language, theme) stay yours."}
      </GroupNote>

      <GroupTitle>{fr ? "Vous" : "You"}</GroupTitle>
      <Group>
        <LinkRow href="#fonctions" icon={I.landmark({ className: ic })} title={fr ? "Comptes pour lesquels je travaille" : "Accounts I work for"} />
        <BackToMine lang={lang} name={acting.by.display_name} />
      </Group>

      <GroupTitle>{fr ? "Aide et informations" : "Help and information"}</GroupTitle>
      <Group>
        <GuideRows lang={lang} tours={tours} />
        <LinkRow href="/regles" icon={I.book({ className: ic })} title={fr ? "Règles de la communauté" : "Community rules"} />
      </Group>
      <p className="flex items-center justify-center gap-1 px-5 pt-4 text-center text-[12px] text-muted">
        <Chevron /> POLITIQUE · @{viewer.handle} · {fr ? "par" : "by"} @{acting.by.handle}
      </p>
    </div>
  );

  const panels: Panel[] = [
    ...(editor
      ? [
          {
            id: "profil",
            title: fr ? "Profil public du compte" : "Account's public profile",
            content: (
              <>
                <PanelIntro>{fr ? "Ce que tout le monde voit sur la page du compte. Le nom d'utilisateur ne change pas." : "What everyone sees on the account's page. The username doesn't change."}</PanelIntro>
                <div className="px-4 py-3">
                  <ProfileForm viewer={viewer} lang={lang} lockHandle />
                </div>
              </>
            ),
          },
        ]
      : []),
    ...teamPanels,
  ];

  return <SettingsApp title={t.settings.title} index={index} panels={panels} />;
}
