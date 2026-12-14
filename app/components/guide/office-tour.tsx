"use client";

import type { GuideOffice } from "@/lib/guide";
import type { I } from "../ui/icons";
import type { TourStep } from "./tour";
import { AcceptDemo, AnswerDemo, ComposeAsDemo, HandoverDemo, InviteDemo, LinkDemo, LogDemo, PermanenceDemo, PromiseUpdateDemo, RolesDemo, ShowcaseDemo, SwitchDemo, TwoAccountsDemo } from "./office-demos";
import { ChatDemo, ComposeDemo } from "./tour-demos";

/**
 * The office accounts' two tours (Ulrich, 2026-12-14: "make sure office accounts get a full tour on
 * how those specific features work... same for contributors... how to manage their personal
 * accounts as well. Specific to each, very straightforward and comprehensive").
 *
 * - office: the office's own login (the town hall's account) and the holder who linked their
 *   personal account. What the account is, answering residents, communicating, the team, the end
 *   of a term, and the safety rules.
 * - team: admins and contributors, who work for the office with their own login (X's
 *   "delegate"). Two accounts, never mixed: switching, the green strip, what they may do for the
 *   office, the log, and keeping their own account apart.
 *
 * Same machinery as the citizen's tour (tour.tsx): real screens reached by tapping, a light on
 * what is explained, and a film of each action.
 */

const mark = (name: string) => `[data-tour="${name}"]`;
type Chapter = { icon: keyof typeof I; name: string };

export function officeChapters(fr: boolean, variant: "office" | "team"): Chapter[] {
  return variant === "office"
    ? [
        { icon: "landmark", name: fr ? "Le compte" : "The account" },
        { icon: "reply", name: fr ? "Répondre aux habitants" : "Answering residents" },
        { icon: "mail", name: fr ? "Communiquer" : "Communicating" },
        { icon: "people", name: fr ? "Votre équipe" : "Your team" },
        { icon: "shield", name: fr ? "Mandat et sécurité" : "Term and safety" },
      ]
    : [
        { icon: "people", name: fr ? "Deux comptes" : "Two accounts" },
        { icon: "landmark", name: fr ? "Agir pour le compte" : "Acting for the account" },
        { icon: "shield", name: fr ? "Règles de l'équipe" : "Team rules" },
        { icon: "user", name: fr ? "Votre compte à vous" : "Your own account" },
      ];
}

export function officePlaces(fr: boolean, o: GuideOffice): Record<string, string> {
  const places: Record<string, string> = {
    "/accueil": fr ? "Accueil" : "Home",
    "/messages": "Messages",
    "/parametres": fr ? "Paramètres" : "Settings",
    [`/u/${o.handle}`]: o.name,
    [`/elus/${o.officialId}`]: fr ? "Tableau de bord de la fonction" : "The office's dashboard",
  };
  if (o.slug) places[`/decouvertes/${o.slug}`] = fr ? "Découvertes" : "Discoveries";
  return places;
}

/** The office's own tour: its login, or the holder's linked personal account. */
export function officePlan(fr: boolean, name: string, o: GuideOffice): TourStep[] {
  const t = (f: string, e: string) => (fr ? f : e);
  const holder = o.role === "titulaire";
  const profile = `/u/${o.handle}`;
  const desk = `/elus/${o.officialId}`;
  const steps: TourStep[] = [
    {
      id: "office-welcome",
      chapter: -1,
      kind: "hero",
      title: holder ? t(`${name}, le guide de votre fonction`, `${name}, your office's guide`) : t(`${o.name} : le guide du compte de fonction`, `${o.name}: the office account's guide`),
      body: t(
        `En cinq minutes : à quoi sert le compte « ${o.title} », comment répondre aux habitants, publier, constituer votre équipe sans jamais partager le mot de passe, et ce qui se passe à la fin du mandat. On vous emmène sur chaque écran.`,
        `In five minutes: what the “${o.title}” account is for, how to answer residents, post, build your team without ever sharing the password, and what happens at the end of the term. We take you to each screen.`,
      ),
    },
  ];

  // 1. The account
  if (holder) {
    steps.push({
      id: "office-switch",
      chapter: 0,
      target: `${mark("tab-menu")}, ${mark("nav-accounts")}`,
      title: t("Passez d'un compte à l'autre", "Switch between your accounts"),
      body: t(
        `Pour agir au nom de « ${o.name} » : votre photo, « Vos comptes », puis la fonction. Une bande verte le rappelle en haut de l'écran ; « Mon compte » vous ramène sur votre compte personnel.`,
        `To act as “${o.name}”: your picture, “Your accounts”, then the office. A green strip at the top says so; “My account” takes you back to your personal account.`,
      ),
      tip: t("Sur ordinateur : l'icône à côté de votre nom, en bas à gauche", "On a computer: the icon next to your name, bottom left"),
      demo: (p) => <SwitchDemo {...p} />,
    });
  }
  steps.push(
    {
      id: "office-profile",
      chapter: 0,
      path: profile,
      target: `${mark("profile-name")}`,
      title: t("Un compte qui appartient à la fonction", "An account that belongs to the office"),
      body: t(
        `« ${o.name} » appartient à la fonction, pas à une personne : son @nom, son badge et ses abonnés restent d'un mandat à l'autre. Ce qui est publié ici engage l'institution : ton officiel, informations vérifiées, jamais de campagne.`,
        `“${o.name}” belongs to the office, not to a person: its @name, badge and followers stay from one term to the next. What is posted here speaks for the institution: official tone, checked information, never campaigning.`,
      ),
      tip: t("Gardez vos opinions pour votre compte personnel", "Keep your opinions for your personal account"),
    },
    {
      id: "office-link",
      chapter: 0,
      path: profile,
      target: mark("profile-office"),
      title: t("Le titulaire relie son compte personnel", "The holder links their personal account"),
      body: t(
        "Le compte de la fonction pour l'information officielle, le compte personnel du titulaire pour sa propre voix. Le titulaire le relie dans Paramètres › Vérification : il agit alors pour la fonction sans son mot de passe, et garde ses abonnés et ses messages.",
        "The office's account for official information, the holder's personal account for their own voice. The holder links it in Settings › Verification: they then act for the office without its password, and keep their own followers and messages.",
      ),
      demo: (p) => <LinkDemo {...p} />,
    },
  );

  // 2. Answering residents
  steps.push(
    {
      id: "office-desk",
      chapter: 1,
      path: desk,
      target: mark("official-stats"),
      title: t("Votre tableau de bord public", "Your public dashboard"),
      body: t(
        "Visibles par tous : les interpellations en attente, votre taux de réponse et les électeurs inscrits ici. Chaque réponse fait monter le taux. Dessous : Interpellations, Promesses, Permanences, Publications.",
        "Seen by everyone: the questions awaiting an answer, your answer rate and the voters registered here. Every answer raises the rate. Below: Public questions, Promises, Live sessions, Posts.",
      ),
      tip: t("Triez par « Les plus soutenues » pour répondre d'abord à ce qui compte le plus", "Sort by “Most backed” to answer what matters most first"),
    },
    {
      id: "office-answer",
      chapter: 1,
      path: desk,
      target: mark("official-head"),
      title: t("Répondez aux interpellations", "Answer the questions"),
      body: t(
        "Ouvrez une interpellation, « Répondre », et donnez une réponse claire, avec une date ou un chiffre. Elle part au nom de la fonction, tous ceux qui l'ont soutenue sont prévenus et le statut passe à « Répondue ».",
        "Open a question, “Answer”, and give a clear answer, with a date or a figure. It goes out in the office's name, everyone who backed it is told and the status turns to “Answered”.",
      ),
      demo: (p) => <AnswerDemo {...p} />,
    },
    {
      id: "office-promises",
      chapter: 1,
      path: desk,
      target: mark("official-head"),
      title: t("Faites vivre vos promesses", "Keep your promises up to date"),
      body: t(
        "Onglet Promesses : à chaque avancée, ajoutez un point avec sa source (communiqué, photo, arrêté) et faites passer le statut de « Annoncée » à « En cours » puis « Tenue ».",
        "Promises tab: at each step, add an update with its source (press release, photo, decree) and move the status from “Announced” to “In progress” then “Kept”.",
      ),
      demo: (p) => <PromiseUpdateDemo {...p} />,
    },
    {
      id: "office-sessions",
      chapter: 1,
      path: desk,
      target: mark("official-head"),
      title: t("Tenez des permanences en ligne", "Hold live sessions online"),
      body: t(
        "Onglet Permanences : programmez un créneau, une publication l'annonce et les habitants y posent leurs questions. « Démarrer » à l'heure, répondez en direct, puis « Terminer ».",
        "Live sessions tab: schedule a slot, a post announces it and residents ask their questions there. “Start” on time, answer live, then “End”.",
      ),
      demo: (p) => <PermanenceDemo {...p} />,
    },
  );

  // 3. Communicating
  steps.push(
    {
      id: "office-post",
      chapter: 2,
      path: "/accueil",
      target: mark("compose"),
      title: t("Publiez les annonces officielles", "Post official announcements"),
      body: t(
        "Coupures, travaux, événements, conseils : publiez-les avec photo ou sondage, rattachés à la commune pour toucher ses habitants. Épinglez la plus importante en haut du profil (menu ⋯).",
        "Outages, works, events, council meetings: post them with a photo or a poll, attached to the commune to reach its residents. Pin the most important one to the profile (⋯ menu).",
      ),
      tip: t("Une publication se corrige pendant 5 minutes", "A post can be corrected for 5 minutes"),
      demo: (p) => <ComposeDemo {...p} />,
    },
    {
      id: "office-messages",
      chapter: 2,
      path: "/messages",
      target: mark("dm-new"),
      title: t("Les messages de la fonction", "The office's messages"),
      body: t(
        "Les habitants écrivent à la fonction. Votre équipe voit ces conversations et y répond en son nom ; le journal garde qui a répondu. Jamais de numéro personnel dans une conversation officielle.",
        "Residents write to the office. Your team sees these conversations and answers in its name; the log keeps who answered. Never a personal number in an official conversation.",
      ),
      demo: (p) => <ChatDemo {...p} />,
    },
  );
  if (o.slug) {
    steps.push({
      id: "office-showcase",
      chapter: 2,
      path: `/decouvertes/${o.slug}`,
      target: mark("town-hall"),
      title: t("Le mot de la mairie", "The town hall's word"),
      body: t(
        "La vitrine de votre commune, vue par visiteurs et investisseurs, a l'encadré de la mairie : mot d'accueil, prochain événement, site. Seuls la fonction, son titulaire et son équipe le modifient.",
        "Your commune's showcase, seen by visitors and investors, has the town hall's box: welcome word, next event, website. Only the office, its holder and its team can edit it.",
      ),
      demo: (p) => <ShowcaseDemo {...p} />,
    });
  }

  // 4. The team
  steps.push(
    {
      id: "office-team",
      chapter: 3,
      path: "/parametres",
      hash: "#equipe",
      target: mark("team-invite"),
      title: t("Constituez votre équipe", "Build your team"),
      body: t(
        "Invitez vos collaborateurs par leur @nom. Chacun garde sa propre connexion et agit pour la fonction depuis son compte, comme sur X. Personne n'a besoin du mot de passe ni des codes de la fonction : ne les partagez jamais.",
        "Invite your staff by their @name. Each keeps their own login and acts for the office from their account, as on X. Nobody needs the office's password or codes: never share them.",
      ),
      tip: t("Jusqu'à 25 membres par fonction", "Up to 25 members per office"),
      demo: (p) => <InviteDemo {...p} />,
    },
    {
      id: "office-roles",
      chapter: 3,
      path: "/parametres",
      hash: "#equipe",
      target: mark("team-roles"),
      title: t("Le bon rôle pour chacun", "The right role for each person"),
      body: t(
        "Admin : tout le travail, plus le profil et l'équipe. Contributeur : publier, répondre, écrire, promesses, permanences, mot de la mairie. Réglages, vérification et suppression : la connexion de la fonction seulement.",
        "Admin: all the work, plus the profile and the team. Contributor: post, answer, write, promises, live sessions, the town hall's word. Settings, verification and deletion: the office's own login only.",
      ),
      demo: (p) => <RolesDemo {...p} />,
    },
    {
      id: "office-log",
      chapter: 3,
      path: "/parametres",
      hash: "#equipe",
      target: mark("team-log"),
      title: t("Le journal : qui a fait quoi", "The log: who did what"),
      body: t(
        "Chaque action faite pour la fonction est signée ici du nom de son auteur. Le public ne voit que la fonction, l'équipe voit le journal. Quelqu'un part ? Retirez-le : son accès s'arrête à sa prochaine action.",
        "Every action made for the office is signed here with its author's name. The public sees only the office, the team sees the log. Someone leaves? Remove them: their access stops at their next action.",
      ),
      demo: (p) => <LogDemo {...p} />,
    },
  );

  // 5. Term and safety
  steps.push(
    {
      id: "office-handover",
      chapter: 4,
      path: profile,
      target: `${mark("office-archives")}, ${mark("profile-name")}`,
      title: t("La fin d'un mandat", "The end of a term"),
      body: t(
        "Au changement de titulaire, nous faisons la passation sur preuve officielle : les publications du mandat passent, publiques, dans « Mandats précédents ». @nom, badge et abonnés restent. Équipe et compte relié sont détachés, tous les appareils déconnectés.",
        "When the holder changes, we do the handover on official proof: the term's posts move, still public, to “Previous terms”. @name, badge and followers stay. Team and linked account are detached, every device signed out.",
      ),
      tip: t("Prévenez-nous : support@politique-ci.com", "Tell us: support@politique-ci.com"),
      demo: (p) => <HandoverDemo {...p} />,
    },
    {
      id: "office-safety",
      chapter: 4,
      title: t("Les bons réflexes", "Good habits"),
      body: t(
        "Une adresse e-mail de la mairie pour la fonction, jamais une adresse personnelle. Ne partagez jamais son mot de passe ni ses codes : invitez. Relisez l'équipe et le journal chaque mois. Un compte se fait passer pour vous ? Signalez-le depuis son profil.",
        "A town hall e-mail address for the office, never a personal one. Never share its password or codes: invite instead. Review the team and the log every month. An account pretending to be you? Report it from its profile.",
      ),
      demo: (p) => <TwoAccountsDemo {...p} />,
    },
  );

  steps.push({
    id: "office-finish",
    chapter: -1,
    kind: "finish",
    title: t("Votre fonction est prête", "Your office is ready"),
    body: t("Par quoi commencer ?", "Where would you like to start?"),
  });
  return steps;
}

/** The team's tour: admins and contributors, each with their own login. */
export function teamPlan(fr: boolean, name: string, o: GuideOffice): TourStep[] {
  const t = (f: string, e: string) => (fr ? f : e);
  const admin = o.role === "admin";
  const role = admin ? "admin" : t("contributeur", "contributor");
  const desk = `/elus/${o.officialId}`;
  const steps: TourStep[] = [
    {
      id: "team-welcome",
      chapter: -1,
      kind: "hero",
      title: name ? t(`${name}, bienvenue dans l'équipe`, `${name}, welcome to the team`) : t("Bienvenue dans l'équipe", "Welcome to the team"),
      body: t(
        `Vous êtes ${role} de « ${o.name} » : vous agissez pour ce compte avec votre propre connexion, sans jamais connaître son mot de passe. Voici comment changer de compte, ce que vous pouvez faire pour la fonction, et comment garder votre compte à vous bien à part.`,
        `You are ${role} of “${o.name}”: you act for this account with your own login, without ever knowing its password. Here is how to switch accounts, what you can do for the office, and how to keep your own account well apart.`,
      ),
    },

    // 1. Two accounts
    {
      id: "team-offices",
      chapter: 0,
      path: "/parametres",
      hash: "#fonctions",
      target: mark("my-offices"),
      title: t("Les comptes pour lesquels vous travaillez", "The accounts you work for"),
      body: t(
        "Les invitations arrivent dans vos notifications et ici. Acceptez ou refusez ; ensuite « Agir pour ce compte » vous y emmène, et « Quitter l'équipe » est ici aussi.",
        "Invitations reach your notifications and here. Accept or decline; then “Act for this account” takes you there, and “Leave the team” is here too.",
      ),
      demo: (p) => <AcceptDemo {...p} />,
    },
    {
      id: "team-switch",
      chapter: 0,
      target: `${mark("tab-menu")}, ${mark("nav-accounts")}`,
      title: t("Changez de compte en deux gestes", "Switch accounts in two taps"),
      body: t(
        `Votre photo, « Vos comptes », puis « ${o.name} » : l'app se recharge au nom de la fonction. Pour revenir : le même menu, ou « Mon compte » dans la bande verte.`,
        `Your picture, “Your accounts”, then “${o.name}”: the app reloads as the office. To come back: the same menu, or “My account” in the green strip.`,
      ),
      tip: t("Sur ordinateur : l'icône à côté de votre nom, en bas à gauche", "On a computer: the icon next to your name, bottom left"),
      demo: (p) => <SwitchDemo {...p} />,
    },
    {
      id: "team-strip",
      chapter: 0,
      target: mark("acting-bar"),
      title: t("La bande verte : vous parlez pour la fonction", "The green strip: you speak for the office"),
      body: t(
        `Tant que la bande verte est là, tout ce que vous publiez, aimez, suivez ou écrivez l'est au nom de la fonction. Regardez-la avant chaque publication. Pas de bande verte : vous êtes sur votre compte.`,
        `While the green strip is there, everything you post, like, follow or write is in the office's name. Look at it before every post. No green strip: you are on your own account.`,
      ),
      demo: (p) => <TwoAccountsDemo {...p} />,
    },

    // 2. Acting for the account
    {
      id: "team-post",
      chapter: 1,
      path: "/accueil",
      target: mark("compose"),
      title: t("Publier au nom de la fonction", "Posting in the office's name"),
      body: t(
        "Le message part avec le nom et le badge de la fonction, jamais le vôtre : ton officiel, informations vérifiées, pas d'opinion personnelle. Le journal de l'équipe garde votre nom.",
        "The post goes out with the office's name and badge, never yours: official tone, checked information, no personal opinion. The team log keeps your name.",
      ),
      demo: (p) => <ComposeAsDemo {...p} />,
    },
    {
      id: "team-answer",
      chapter: 1,
      path: desk,
      target: mark("official-stats"),
      title: t("Répondre aux habitants", "Answering residents"),
      body: t(
        "Ouvrez une interpellation, « Répondre », publiez : la réponse part au nom de la fonction et ceux qui l'ont soutenue sont prévenus. Dans Messages, les conversations de la fonction sont partagées avec l'équipe.",
        "Open a question, “Answer”, publish: the answer goes out in the office's name and those who backed it are told. In Messages, the office's conversations are shared with the team.",
      ),
      demo: (p) => <AnswerDemo {...p} />,
    },
    {
      id: "team-promises",
      chapter: 1,
      path: desk,
      target: mark("official-head"),
      title: t("Promesses et permanences", "Promises and live sessions"),
      body: t(
        "Un point à chaque avancée d'une promesse, toujours avec sa source. Les permanences : programmez-les, démarrez-les à l'heure, répondez en direct.",
        "An update at each step of a promise, always with its source. Live sessions: schedule them, start them on time, answer live.",
      ),
      demo: (p) => <PromiseUpdateDemo {...p} />,
    },
  ];
  if (o.slug) {
    steps.push({
      id: "team-showcase",
      chapter: 1,
      path: `/decouvertes/${o.slug}`,
      target: mark("town-hall"),
      title: t("Le mot de la mairie", "The town hall's word"),
      body: t(
        "L'encadré de la mairie sur la vitrine de la commune : mot d'accueil, prochain événement, site. En agissant pour la fonction, « Modifier » apparaît ici.",
        "The town hall's box on the commune's showcase: welcome word, next event, website. While acting for the office, “Edit” shows up here.",
      ),
      demo: (p) => <ShowcaseDemo {...p} />,
    });
  }

  // 3. Team rules
  steps.push(
    {
      id: "team-roles",
      chapter: 2,
      title: admin ? t("Vous êtes admin", "You are an admin") : t("Vous êtes contributeur", "You are a contributor"),
      body: admin
        ? t(
            "Tout le travail de la fonction, plus son profil (photo, présentation) et son équipe. Réglages, vérification, @nom et suppression restent à la connexion de la fonction. Appels et directs : personnels, coupés quand vous agissez pour elle.",
        "All of the office's work, plus its profile (picture, bio) and its team. Settings, verification, @name and deletion stay with the office's own login. Calls and lives: personal, off while you act for it.",
          )
        : t(
            "Publier, répondre, écrire, promesses, permanences, mot de la mairie. Pas pour vous : le profil de la fonction, son équipe, ses réglages. Appels et directs : personnels, coupés quand vous agissez pour elle.",
        "Post, answer, write, promises, live sessions, the town hall's word. Not for you: the office's profile, team and settings. Calls and lives: personal, off while you act for it.",
          ),
      demo: (p) => <RolesDemo {...p} />,
    },
    {
      id: "team-log",
      chapter: 2,
      title: t("Tout est signé dans le journal", "Everything is signed in the log"),
      body: t(
        "Le public ne voit que la fonction ; l'équipe voit dans le journal qui a fait quoi, et quand. Personne ne parle pour la fonction sans laisser son nom : c'est ce qui protège chacun.",
        "The public sees only the office; the team sees in the log who did what, and when. Nobody speaks for the office without leaving their name: that protects everyone.",
      ),
      demo: (p) => <LogDemo {...p} />,
    },
  );
  if (admin) {
    steps.push({
      id: "team-manage",
      chapter: 2,
      title: t("Gérer l'équipe", "Managing the team"),
      body: t(
        "Paramètres › Équipe du compte : invitez par @nom, choisissez ou changez le rôle, retirez qui s'en va (accès coupé à sa prochaine action). Jamais le mot de passe de la fonction : une invitation suffit toujours.",
        "Settings › Account team: invite by @name, pick or change the role, remove whoever leaves (access cut at their next action). Never the office's password: an invitation is always enough.",
      ),
      demo: (p) => <InviteDemo {...p} />,
    });
  }

  // 4. Your own account
  steps.push(
    {
      id: "team-mine",
      chapter: 3,
      target: `${mark("acting-bar")}, ${mark("tab-menu")}, ${mark("nav-accounts")}`,
      title: t("Votre compte reste à vous", "Your account stays yours"),
      body: t(
        "Vos abonnés, messages privés, appels, directs, notifications et réglages ne bougent pas : ni la fonction ni l'équipe n'y ont accès. Votre langue et votre thème vous suivent. « Mon compte » pour parler en votre nom.",
        "Your followers, private messages, calls, lives, notifications and settings don't move: neither the office nor the team can see them. Your language and theme follow you. “My account” to speak in your own name.",
      ),
      tip: t("Une opinion ? Votre compte. Une information officielle ? La fonction.", "An opinion? Your account. Official information? The office."),
      demo: (p) => <TwoAccountsDemo {...p} />,
    },
    {
      id: "team-leave",
      chapter: 3,
      path: "/parametres",
      hash: "#fonctions",
      target: mark("my-offices"),
      title: t("Quitter, ou être retiré", "Leaving, or being removed"),
      body: t(
        "Vous changez de poste ? « Quitter l'équipe », ici. Retiré par la fonction ou fin de mandat : l'accès s'arrête aussitôt et l'app revient sur votre compte. On ne vous demandera jamais le mot de passe de la fonction : si quelqu'un le fait, refusez.",
        "Changing jobs? “Leave the team”, here. Removed by the office or end of term: access stops at once and the app goes back to your account. You will never be asked for the office's password: if someone does, refuse.",
      ),
    },
    {
      id: "team-finish",
      chapter: -1,
      kind: "finish",
      title: t("Vous êtes prêt", "You're all set"),
      body: t("Par quoi commencer ?", "Where would you like to start?"),
    },
  );
  return steps;
}
