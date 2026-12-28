import type { OfficeOption } from "./settings-forms";
import { t as dict } from "@/lib/i18n";
import type { AccountType, DmPolicy, Profile, VerificationRequest } from "@/lib/types";
import { CATEGORIES, CATEGORY_LABELS, type Prefs } from "@/lib/notify";
import { communeLabel } from "@/lib/ci-geo";
import { Avatar } from "@/app/components/ui/avatar";
import { I } from "@/app/components/ui/icons";
import type { VotingPlace } from "@/app/components/voting-place";
import { CategorySettings, CommuneSettings, NotificationSettings, QuietSettings } from "./notification-settings";
import { MutedWords } from "./feed-controls";
import { UnderTheHood, type VisibilityReport } from "./under-the-hood";
import { PhoneLink } from "./phone-link";
import { LinkedAccounts } from "./linked-accounts";
import type { Provider } from "@/lib/oauth";
import { DeleteAccount, DisplayForm, DmPolicyRows, PeopleList, ProfileForm, ProtectedRow, ReadReceiptsRow, SignOutButton, VerificationForm, VoteForm } from "./settings-forms";
import { PageHeader } from "@/app/components/shell/shell";
import { SettingsApp, type Panel } from "./settings-app";
import { Chevron, Group, GroupNote, GroupTitle, InfoRow, LinkRow, PanelIntro, StatusChip } from "./ui";
import { GuideRows, type GuideTour } from "./guide-rows";
import { MyOfficesPanel, OfficeTeam, RolesNote, type MyOfficeRow, type OfficeTeamData } from "./office-team";
import { ActingSettings } from "./acting-settings";

const ic = "h-[20px] w-[20px]";

type Person = { id: string; handle: string; display_name: string; avatar_url: string | null };

export type SettingsData = {
  viewer: Profile;
  email: string;
  phone: string | null;
  phoneOn: boolean;
  /** "Continue with" providers switched on (OAUTH_GOOGLE / OAUTH_APPLE). */
  oauth: Provider[];
  /** Every way into this account (email, phone, google, apple), with the address each carries. */
  identities: { provider: string; email: string | null }[];
  canDelete: boolean;
  votingPlace: VotingPlace;
  /** The member's own birth date and what follows from it (0036). */
  birthDate: string | null;
  teen: boolean;
  dmPolicy: DmPolicy;
  /** Follow requests waiting for an answer. */
  requests: number;
  request: VerificationRequest | null;
  officials: OfficeOption[];
  wanted: AccountType;
  fonction?: string;
  lien?: string;
  blocked: Person[];
  muted: Person[];
  notifPrefs: Prefs;
  mutedWords: string[];
  visibility: VisibilityReport;
  /** Offices this member works for or is invited to (0034). */
  offices: MyOfficeRow[];
  /** Teams this person can see: their office login's, the office they act for, those they manage. */
  teams: OfficeTeamData[];
};

/** The settings list and its screens, from data already fetched (page.tsx). */
export function SettingsView({ viewer, email, phone, phoneOn, oauth, identities, canDelete, votingPlace, birthDate, teen, dmPolicy, requests, request, officials, wanted, fonction, lien, blocked, muted, notifPrefs, mutedWords, visibility, offices, teams }: SettingsData) {
  const lang = viewer.lang;
  const fr = lang === "fr";
  const t = dict(lang);
  const place = communeLabel(votingPlace.vote_commune_id ?? null, lang);

  const verifChip = viewer.verified ? (
    <StatusChip tone="green">{fr ? "Vérifié" : "Verified"}</StatusChip>
  ) : request?.status === "pending" ? (
    <StatusChip tone="orange">{fr ? "En cours" : "In review"}</StatusChip>
  ) : request?.status === "rejected" ? (
    <StatusChip tone="muted">{fr ? "Refusée" : "Declined"}</StatusChip>
  ) : undefined;
  const hiddenCount = blocked.length + muted.length;
  const invites = offices.filter((o) => !o.accepted).length;
  const teamCount = teams.reduce((n, t) => n + t.members.filter((m) => m.accepted_at).length, 0);
  const teamPanels: Panel[] = [
    {
      id: "equipe",
      title: fr ? "Équipe du compte" : "Account team",
      content: teams.length ? (
        <>
          {teams.map((d) => (
            <div key={d.officialId}>
              {teams.length > 1 && <p className="px-4 pt-5 text-[17px] font-bold">{d.title}</p>}
              <OfficeTeam data={d} lang={lang} />
            </div>
          ))}
        </>
      ) : (
        <>
          <PanelIntro>{fr ? "Une équipe se forme autour d'un compte de fonction. Ce compte-ci n'en a pas." : "A team forms around an office account. This account has none."}</PanelIntro>
          <RolesNote fr={fr} />
        </>
      ),
    },
    {
      id: "fonctions",
      title: fr ? "Comptes de fonction" : "Office accounts",
      content: <MyOfficesPanel offices={offices} lang={lang} current={viewer.acting?.officialId ?? null} />,
    },
  ];

  // The office guides this account can replay: its own office (login or holder) and its teams.
  const tours: GuideTour[] = [];
  const seen = new Set<string>();
  const addTour = (variant: GuideTour["variant"], officialId: string, title: string) => {
    if (seen.has(`${variant}:${officialId}`)) return;
    seen.add(`${variant}:${officialId}`);
    tours.push({ variant, officialId, title });
  };
  for (const d of teams) if (d.as === "login" || d.as === "titulaire") addTour("office", d.officialId, d.title);
  for (const o of offices) if (o.accepted) addTour(o.role === "titulaire" ? "office" : "team", o.official_id, o.title || o.display_name);
  if (viewer.acting) addTour(viewer.acting.role === "titulaire" ? "office" : "team", viewer.acting.officialId, viewer.acting.title);

  // Working for an office account: only what the team may do here (lib/office-acting.ts).
  if (viewer.acting) {
    return <ActingSettings viewer={viewer} acting={viewer.acting} lang={lang} teamPanels={teamPanels} teamCount={teamCount} tours={tours} />;
  }
  const themeName = t.settings.themes[viewer.theme] ?? t.settings.themes.system;

  // ---------------------------------------------------------------------------------------------
  // The list
  // ---------------------------------------------------------------------------------------------
  const index = (
    <div className="pb-10">
      <PageHeader title={t.settings.title} back="/accueil" backLabel={t.common.back} />
      <div className="px-4 pt-4">
        <a href="#profil" className="card tap-row flex items-center gap-3.5 px-4 py-3.5">
          <Avatar src={viewer.avatar_url} name={viewer.display_name} size={56} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[17px] font-bold leading-tight">{viewer.display_name}</span>
            <span className="block truncate text-[14px] text-muted">@{viewer.handle}</span>
            <span className="mt-1 block text-[13px] font-semibold text-green-deep">{t.profile.edit}</span>
          </span>
          <Chevron />
        </a>
      </div>

      <GroupTitle>{fr ? "Votre compte" : "Your account"}</GroupTitle>
      <Group>
        <LinkRow href="#compte" icon={I.shield({ className: ic })} title={fr ? "Compte et connexion" : "Account and sign-in"} help={email || (phone ? `+${phone.replace(/^\+/, "")}` : undefined)} />
        <LinkRow href="#vote" icon={I.ballot({ className: ic })} title={fr ? "Lieu de vote" : "Voting place"} help={place ? `${place.commune} · ${fr ? "visible par vous seul" : "only you can see it"}` : fr ? "À renseigner pour retrouver vos élus" : "Set it to find your officials"} />
        <LinkRow href="#verification" icon={I.check({ className: ic })} title={fr ? "Badge vérifié" : "Verified badge"} help={verifChip ? undefined : fr ? "Pour les élus, institutions et médias" : "For officials, institutions and media"} value={verifChip} />
      </Group>

      {(teams.length > 0 || offices.length > 0) && (
        <>
          <GroupTitle>{fr ? "Comptes de fonction" : "Office accounts"}</GroupTitle>
          <Group>
            {teams.length > 0 && <LinkRow href="#equipe" icon={I.people({ className: ic })} title={fr ? "Équipe du compte" : "Account team"} help={fr ? "Collaborateurs, rôles, journal" : "Team members, roles, log"} value={teamCount > 0 ? String(teamCount) : undefined} />}
            {offices.length > 0 && <LinkRow href="#fonctions" icon={I.landmark({ className: ic })} title={fr ? "Comptes pour lesquels je travaille" : "Accounts I work for"} help={invites ? (fr ? `${invites} invitation${invites > 1 ? "s" : ""} à répondre` : `${invites} invitation${invites > 1 ? "s" : ""} to answer`) : undefined} value={invites ? <StatusChip tone="orange">{invites}</StatusChip> : String(offices.length)} />}
          </Group>
        </>
      )}

      <GroupTitle>{fr ? "Confidentialité et sécurité" : "Privacy and safety"}</GroupTitle>
      <Group>
        <LinkRow href="#confidentialite" icon={I.eye({ className: ic })} title={fr ? "Confidentialité" : "Privacy"} help={fr ? "Qui voit vos publications et peut vous écrire" : "Who sees your posts and can message you"} value={requests > 0 ? <StatusChip tone="orange">{requests}</StatusChip> : undefined} />
        <LinkRow href="#bloques" icon={I.people({ className: ic })} title={fr ? "Comptes bloqués et masqués" : "Blocked and muted accounts"} value={hiddenCount > 0 ? String(hiddenCount) : undefined} />
        <LinkRow href="#mots-masques" icon={I.x({ className: ic })} title={fr ? "Mots masqués" : "Muted words"} help={fr ? "Ne plus voir certains mots ou #hashtags" : "Stop seeing some words or #hashtags"} value={mutedWords.length > 0 ? String(mutedWords.length) : undefined} />
        <LinkRow href="#sous-le-capot" icon={I.sparkle({ className: ic })} title={fr ? "Sous le capot" : "Under the hood"} help={fr ? "Limites sur votre compte et vos publications" : "Limits on your account and posts"} />
      </Group>

      <GroupTitle>{fr ? "Préférences" : "Preferences"}</GroupTitle>
      <Group>
        <LinkRow href="#notifications" icon={I.bell({ className: ic })} title="Notifications" help={fr ? "Pause, ne pas déranger, pharmacies, prix…" : "Pause, do not disturb, pharmacies, prices…"} />
        <LinkRow href="#affichage" icon={I.sliders({ className: ic })} title={fr ? "Affichage et langue" : "Display and language"} help={`${fr ? "Français" : "English"} · ${fr ? "thème" : "theme"} ${themeName.toLowerCase()}`} />
      </Group>

      <GroupTitle>{fr ? "Aide et informations" : "Help and information"}</GroupTitle>
      <Group>
        <GuideRows lang={lang} tours={tours} />
        <LinkRow href="/regles" icon={I.book({ className: ic })} title={fr ? "Règles de la communauté" : "Community rules"} />
        <LinkRow href="/jeunes" icon={I.people({ className: ic })} title={fr ? "Jeunes et parents" : "Teens and parents"} />
        <LinkRow href="/confidentialite" icon={I.clipboard({ className: ic })} title={fr ? "Politique de confidentialité" : "Privacy policy"} />
      </Group>

      <Group className="mt-6">
        <SignOutButton lang={lang} />
      </Group>
      {/* Deleting the account is one tap from the settings list, where people (and App Review) look for it. */}
      {canDelete && (
        <Group className="mt-3">
          <LinkRow href="#supprimer" icon={I.trash({ className: `${ic} text-orange` })} title={fr ? "Supprimer mon compte" : "Delete my account"} />
        </Group>
      )}
      <p className="px-5 pt-4 text-center text-[12px] text-muted">POLITIQUE · @{viewer.handle}</p>
    </div>
  );

  // ---------------------------------------------------------------------------------------------
  // The screens
  // ---------------------------------------------------------------------------------------------
  const panels: Panel[] = [
    {
      id: "profil",
      title: t.settings.profile,
      content: (
        <>
          <PanelIntro>{fr ? "Ce que tout le monde voit sur votre page." : "What everyone sees on your page."}</PanelIntro>
          <div className="px-4 py-3">
            <ProfileForm viewer={viewer} lang={lang} />
          </div>
        </>
      ),
    },
    {
      id: "compte",
      title: fr ? "Compte et connexion" : "Account and sign-in",
      content: (
        <>
          <GroupTitle>{fr ? "Connexion" : "Sign-in"}</GroupTitle>
          <Group>
            <InfoRow icon={I.mail({ className: ic })} title={t.settings.email} help={<span className="break-all">{email || (fr ? "Aucune" : "None")}</span>} />
            {birthDate && <InfoRow icon={I.calendar({ className: ic })} title={fr ? "Date de naissance" : "Date of birth"} help={`${new Date(`${birthDate}T00:00:00Z`).toLocaleDateString(fr ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} · ${fr ? "visible par vous seul" : "only you can see it"}`} />}
            {phoneOn && (
              <div className="px-4 py-3.5">
                <PhoneLink lang={lang} current={phone} />
              </div>
            )}
            {oauth.length > 0 && (
              <div className="px-4 py-3.5">
                <LinkedAccounts lang={lang} enabled={oauth} linked={identities.filter((i) => i.provider === "google" || i.provider === "apple")} total={identities.length} />
              </div>
            )}
          </Group>
          <GroupNote>
            {fr
              ? `Pas de mot de passe : vous recevez un code à chaque connexion, par e-mail${phoneOn ? " ou sur votre téléphone" : ""}${oauth.length ? `, ou vous passez par ${oauth.map((p) => (p === "google" ? "Google" : "Apple")).join(" ou ")}. Un compte Google ou Apple à la même adresse e-mail ouvre ce compte tout seul ; à une autre adresse, liez-le ici d'abord` : ""}.`
              : `No password: you get a code each time you sign in, by e-mail${phoneOn ? " or on your phone" : ""}${oauth.length ? `, or you go through ${oauth.map((p) => (p === "google" ? "Google" : "Apple")).join(" or ")}. A Google or Apple account with the same e-mail address opens this account by itself; with another address, link it here first` : ""}.`}
          </GroupNote>

          <Group className="mt-6">
            <SignOutButton lang={lang} />
          </Group>

          {canDelete && (
            <>
              <GroupTitle>{fr ? "Zone sensible" : "Danger zone"}</GroupTitle>
              <Group>
                <DeleteAccount lang={lang} handle={viewer.handle} />
              </Group>
            </>
          )}
        </>
      ),
    },
    {
      id: "vote",
      title: fr ? "Lieu de vote" : "Voting place",
      content: (
        <>
          <PanelIntro>
            <span className="mb-2 flex w-fit items-center gap-1.5 rounded-full bg-green-soft px-2.5 py-1 text-[12px] font-semibold text-green-deep">
              {I.eye({ className: "h-3.5 w-3.5" })} {fr ? "Visible par vous seul" : "Only you can see it"}
            </span>
            {t.settings.votingHelp}
          </PanelIntro>
          <div className="px-4 py-3">
            <VoteForm
              lang={lang}
              initial={votingPlace}
              teen={teen}
            />
          </div>
        </>
      ),
    },
    {
      id: "verification",
      title: fr ? "Badge vérifié" : "Verified badge",
      content: (
        <>
          {!(viewer.verified && !fonction) && request?.status !== "pending" && <PanelIntro>{t.settings.verificationIntro}</PanelIntro>}
          <div className="px-4 py-3">
            {viewer.verified && !fonction ? (
              <p className="flex items-center gap-2 rounded-2xl bg-green-soft px-4 py-3.5 text-[14px] font-semibold text-green-deep">{I.check({ className: "h-5 w-5" })} {t.settings.approved}</p>
            ) : request?.status === "pending" ? (
              <div className="rounded-2xl bg-orange-soft px-4 py-3.5 text-[14px] text-orange">
                <p className="font-semibold">{t.settings.pending}</p>
                <p className="mt-1">{fr ? "Vous recevrez une notification dès qu'elle aura été examinée." : "You'll get a notification as soon as it has been reviewed."}</p>
              </div>
            ) : (
              <>
                {request?.status === "rejected" && (
                  <p className="mb-4 rounded-2xl bg-paper px-4 py-3 text-[14px] text-muted">
                    <b className="text-ink">{t.settings.rejected}.</b> {request.notes}
                  </p>
                )}
                <VerificationForm lang={lang} userId={viewer.id} defaultType={wanted} defaultName={viewer.display_name} officials={officials} defaultOfficial={fonction && /^[0-9a-f-]{36}$/.test(fonction) ? fonction : ""} defaultKind={lien === "personnel" ? "personal" : "office"} history={viewer.posts_count} />
              </>
            )}
          </div>
        </>
      ),
    },
    {
      id: "confidentialite",
      title: fr ? "Confidentialité" : "Privacy",
      content: (
        <>
          {teen && (
            <div className="mx-4 mb-1 mt-3 rounded-2xl bg-green-soft px-4 py-3.5 text-[14px] leading-relaxed text-green-deep">
              <p className="flex items-center gap-2 font-semibold">{I.shield({ className: "h-[18px] w-[18px] flex-none" })} {fr ? "Compte protégé jusqu'à vos 18 ans" : "Protected until you turn 18"}</p>
              <p className="mt-1">
                {fr ? "Ces réglages ont été choisis pour vous. Certains ne peuvent pas être ouverts à tout le monde avant 18 ans. " : "These settings were chosen for you. Some cannot be opened to everyone before 18. "}
                <a href="/jeunes" className="font-semibold underline underline-offset-2">{fr ? "Voir toutes les protections" : "See all protections"}</a>
              </p>
            </div>
          )}
          {viewer.account_type === "citoyen" && (
            <>
              <GroupTitle>{fr ? "Vos publications" : "Your posts"}</GroupTitle>
              <Group>
                <ProtectedRow lang={lang} on={Boolean(viewer.protected)} />
                {(viewer.protected || requests > 0) && <LinkRow href="/abonnes/demandes" title={fr ? "Demandes d'abonnement" : "Follow requests"} value={requests > 0 ? <StatusChip tone="orange">{requests}</StatusChip> : undefined} />}
              </Group>
              <GroupNote>{fr ? "Vos questions aux élus et vos directs restent publics." : "Your questions to officials and your lives stay public."}</GroupNote>
            </>
          )}
          <GroupTitle>{fr ? "Messages et appels" : "Messages and calls"}</GroupTitle>
          <Group>
            <ReadReceiptsRow lang={lang} on={viewer.read_receipts !== false} />
            <DmPolicyRows lang={lang} policy={dmPolicy} teen={teen} />
            <InfoRow title={fr ? "Qui peut vous appeler" : "Who can call you"} help={fr ? "Seuls les comptes que vous suivez. Un inconnu ne peut pas faire sonner votre téléphone." : "Only accounts you follow. A stranger can't ring your phone."} value={fr ? "Abonnements" : "Following"} />
          </Group>
          <GroupNote>{fr ? "Les conversations où vous avez déjà répondu restent ouvertes. Pour ne plus recevoir les messages d'une personne, bloquez-la." : "Conversations you have already replied in stay open. To stop someone's messages, block them."}</GroupNote>

          <GroupTitle>{fr ? "Vos informations" : "Your information"}</GroupTitle>
          <Group>
            <LinkRow href="#vote" title={fr ? "Lieu de vote" : "Voting place"} help={fr ? "Privé : sert à vous relier à vos élus, jamais affiché." : "Private: links you to your officials, never shown."} />
            <LinkRow href="#profil" title={fr ? "Commune affichée sur le profil" : "Commune shown on your profile"} help={`${fr ? "Public" : "Public"} · ${communeLabel(viewer.shown_commune_id)?.commune ?? t.settings.none}`} />
          </Group>

          <GroupTitle>{fr ? "Sécurité" : "Safety"}</GroupTitle>
          <Group>
            <LinkRow href="#bloques" title={fr ? "Comptes bloqués et masqués" : "Blocked and muted accounts"} value={hiddenCount > 0 ? String(hiddenCount) : undefined} />
            <LinkRow href="/confidentialite" title={fr ? "Politique de confidentialité" : "Privacy policy"} />
          </Group>
        </>
      ),
    },
    ...(canDelete
      ? [{
          id: "supprimer",
          title: fr ? "Supprimer mon compte" : "Delete my account",
          content: <Group><DeleteAccount lang={lang} handle={viewer.handle} /></Group>,
        }]
      : []),
    {
      id: "bloques",
      title: fr ? "Comptes bloqués et masqués" : "Blocked and muted",
      content: <PeopleList lang={lang} blocked={blocked} muted={muted} />,
    },
    {
      id: "mots-masques",
      title: fr ? "Mots masqués" : "Muted words",
      content: <MutedWords lang={lang} initial={mutedWords} />,
    },
    {
      id: "sous-le-capot",
      title: fr ? "Sous le capot" : "Under the hood",
      content: <UnderTheHood lang={lang} report={visibility} />,
    },
    {
      id: "notifications",
      title: "Notifications",
      content: <NotificationSettings lang={lang} initial={notifPrefs} voteCommuneId={votingPlace.vote_commune_id ?? null} />,
    },
    // One screen per kind of notification, and two shared ones, all under Notifications.
    ...CATEGORIES.map((c): Panel => ({
      id: `notifications-${c}`,
      title: CATEGORY_LABELS[lang][c].label,
      parent: "notifications",
      content: <CategorySettings c={c} lang={lang} initial={notifPrefs} voteCommuneId={votingPlace.vote_commune_id ?? null} />,
    })),
    {
      id: "notifications-calme",
      title: fr ? "Ne pas déranger" : "Do not disturb",
      parent: "notifications",
      content: <QuietSettings lang={lang} initial={notifPrefs} />,
    },
    {
      id: "notifications-communes",
      title: fr ? "Mes communes" : "My communes",
      parent: "notifications",
      content: <CommuneSettings lang={lang} initial={notifPrefs} voteCommuneId={votingPlace.vote_commune_id ?? null} />,
    },
    {
      id: "affichage",
      title: fr ? "Affichage et langue" : "Display and language",
      content: <DisplayForm lang={lang} theme={viewer.theme} lowData={viewer.low_data} />,
    },
  ];

  return <SettingsApp title={t.settings.title} index={index} panels={[...panels, ...teamPanels]} />;
}
