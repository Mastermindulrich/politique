"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { openAppSetup } from "@/app/components/shell/app-setup";
import { useToast } from "@/app/components/ui/toast";
import { I } from "@/app/components/ui/icons";
import { Chevron, Group, GroupNote, GroupTitle, LinkRow, PanelIntro, SwitchRow } from "./ui";
import { chime } from "@/app/components/notify/notification-center";
import { haptic } from "@/lib/haptics";
import { communeById, communes, placeName } from "@/lib/ci-geo";
import { OPPORTUNITY_KINDS, OPPORTUNITY_LABEL } from "@/lib/everyday";
import {
  CATEGORY_GROUPS,
  CATEGORY_LABELS,
  FROM_CATEGORIES,
  MAX_EXTRA_COMMUNES,
  callsRing,
  defaultPref,
  type Category,
  type From,
  type Lang,
  type NotifOptions,
  type Prefs,
} from "@/lib/notify";
import { sendTestNotification, updateNotificationPrefs } from "@/lib/notify-actions";
import { androidShell } from "@/lib/android-shell";
import { isNativeApp, pushDiagnostics, type PushAttempt } from "@/lib/native";
import { disablePush, enablePush, pushState, type PushState } from "@/lib/push-client";

/*
 * Settings > Notifications, the way a phone presents them: one screen with a line per kind of
 * notification (what it says on the right tells how it is set), and a screen of its own for each,
 * reached by its #anchor (#notifications-pharmacies...), so the phone's back gesture returns.
 * Every screen reads and writes one shared copy of the preferences, saved shortly after a change.
 * The database applies them itself (migration 0029), whatever creates a notification.
 */

// ------------------------------------------------------------------------------------------------
// One shared copy of the preferences for every notification screen
// ------------------------------------------------------------------------------------------------
let current: Prefs | null = null;
const listeners = new Set<() => void>();
let saveTimer: number | undefined;
let onSaveError: (() => void) | null = null;

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function set(next: Prefs, save = true) {
  current = next;
  listeners.forEach((l) => l());
  if (!save) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const p = current!;
    void updateNotificationPrefs(p)
      .then((r) => !r.ok && onSaveError?.())
      .catch(() => onSaveError?.());
    window.dispatchEvent(new CustomEvent("politique:prefs", { detail: { sound: p.sound } }));
  }, 400);
}

/**
 * Whether this is one of the phone apps, known only once the page is alive on the phone. The
 * server never knows, so the first paint must match what it sent: reading isNativeApp() straight
 * into the markup made React throw the whole settings screen away and draw it again in the apps.
 */
const noStore = () => () => {};
function useInApp(): boolean {
  return useSyncExternalStore(noStore, isNativeApp, () => false);
}

function usePrefs(initial: Prefs): [Prefs, (fn: (p: Prefs) => Prefs) => void] {
  if (current === null) current = initial;
  const prefs = useSyncExternalStore(subscribe, () => current ?? initial, () => initial);
  return [prefs, (fn) => set(fn(current ?? initial))];
}

// The first-launch screen, opened again from here, saves the same preferences: follow it.
if (typeof window !== "undefined") {
  window.addEventListener("politique:prefs", (e: Event) => {
    const d = (e as CustomEvent<{ prefs?: Prefs; from?: string }>).detail;
    if (d?.from === "setup" && d.prefs) set({ ...d.prefs, options: d.prefs.options ?? current?.options ?? {}, paused_until: d.prefs.paused_until ?? current?.paused_until ?? null }, false);
  });
}

const inappOn = (p: Prefs, c: Category) => p.inapp[c] ?? defaultPref(c, false);
const pushOn = (p: Prefs, c: Category) => inappOn(p, c) && (p.push[c] ?? defaultPref(c, true));
const withOptions = (p: Prefs, o: Partial<NotifOptions>): Prefs => ({ ...p, options: { ...p.options, ...o } });

// ------------------------------------------------------------------------------------------------
// Words
// ------------------------------------------------------------------------------------------------
const copy = {
  fr: {
    intro: "Choisissez ce qui vous est signalé. Tout reste toujours dans l'onglet Notifications.",
    device: "Cet appareil",
    stateOn: "Activées sur cet appareil",
    stateOff: "Désactivées sur cet appareil",
    on: "Vous recevez les notifications ici, même quand POLITIQUE est fermé.",
    off: "Recevez les notifications sur cet appareil, même quand POLITIQUE est fermé.",
    deniedApp: "Les notifications de POLITIQUE sont coupées sur ce téléphone. Activez-les dans Réglages > Notifications > POLITIQUE, puis revenez ici.",
    denied: "Votre navigateur bloque les notifications de ce site. Autorisez-les dans les réglages du site (icône à gauche de l'adresse), puis rechargez la page.",
    unsupported: "Ce navigateur ne permet pas les notifications push. Essayez Chrome, Edge, Firefox ou Safari récent.",
    unconfigured: "Les notifications push ne sont pas encore disponibles sur le site.",
    ios: "Sur iPhone et iPad, les notifications arrivent par l'application POLITIQUE. Connectez-vous dans l'application pour les recevoir.",
    enable: "Activer",
    disable: "Désactiver ici",
    test: "Envoyer un test",
    testSent: "Test envoyé. Il arrive dans quelques secondes.",
    testNone: "Aucun appareil n'a reçu le test. Désactivez puis réactivez les notifications.",
    rerun: "Revoir la configuration des appels",
    rerunHelp: "Notifications, micro, caméra : l'écran du premier lancement.",
    pause: "Mettre en pause",
    pauseHelp: "Plus rien ne s'affiche sur vos écrans pendant ce temps.",
    paused: (until: string) => `En pause jusqu'à ${until}`,
    resume: "Reprendre maintenant",
    pause1h: "1 heure",
    pauseMorning: "Demain 8 h",
    pauseWeek: "1 semaine",
    quiet: "Ne pas déranger",
    quietOff: "Non",
    communes: "Mes communes",
    communesNone: "À choisir",
    general: "Général",
    sound: "Son dans l'app",
    soundHelp: "Un petit son quand une notification arrive pendant que POLITIQUE est ouvert.",
    previews: "Aperçu des messages",
    previewsHelp: "Afficher le texte des messages privés sur l'écran de vos appareils.",
    allOn: "Activé",
    appOnly: "Dans l'app seulement",
    off2: "Désactivé",
    fromFollowing: "comptes suivis",
    onChange: "si un prix change",
    importantOnly: "importantes",
    error: "Le réglage n'a pas été enregistré. Réessayez.",
    checkTitle: "Vérification de cet appareil",
    checkBridge: "Lien avec l'application",
    checkPerm: "Autorisation du téléphone",
    checkToken: "Identifiant reçu d'Apple ou Google",
    checkSaved: "Enregistré sur nos serveurs",
    checkNever: "Jamais tenté",
    checkYes: "Oui",
    checkNo: "Non",
    phoneOff: "Les notifications sont coupées pour POLITIQUE dans les réglages du téléphone.",
    phoneLock: "Les appels ne peuvent pas s'afficher sur l'écran verrouillé. Sans cette autorisation, un appel entrant n'est qu'une notification.",
    phoneBattery: "Ce téléphone ferme les applications en arrière-plan pour économiser la batterie. Pour recevoir appels et messages quand POLITIQUE est fermée, choisissez Batterie, puis « Sans restriction », et autorisez le démarrage automatique si le téléphone le propose.",
    phoneFix: "Ouvrir les réglages",
    phoneAutostart: "Sur ce téléphone, une application doit aussi être autorisée à démarrer seule. Sans cela, appels et messages n'arrivent que lorsque vous ouvrez POLITIQUE. Activez POLITIQUE dans la liste « Démarrage automatique ».",
    phoneAutostartOpen: "Ouvrir le démarrage automatique",
    phoneAutostartDone: "C'est fait",
    phoneAllow: "Autoriser",
    // A category's screen
    allow: "Autoriser",
    allowHelp: "Dans la liste des notifications et sur la pastille.",
    pushRow: "Sur l'écran de mes appareils",
    pushRowHelp: "Bannière et son sur votre téléphone ou votre ordinateur.",
    ring: "Faire sonner mes appareils",
    ringHelp: "Les appels n'arrivent que des comptes que vous suivez. Coupé, on peut toujours vous laisser un message.",
    preview: "Aperçu",
    from: "De la part de",
    everyone: "Tout le monde",
    following: "Les comptes que je suis",
    fromNote: "Les comptes bloqués ou masqués ne vous notifient jamais.",
    level: "Quelles alertes",
    levelAll: "Toutes",
    levelAllHelp: "Informations, vigilance et urgences.",
    levelImportant: "Les plus importantes",
    levelImportantHelp: "Vigilance et urgences seulement.",
    where: "Pour quelles communes",
    whereNone: "Indiquez votre lieu de vote ou ajoutez une commune.",
    whereEdit: "Modifier mes communes",
    products: "Quels prix",
    fuel: "Carburant",
    fuelHelp: "Super, gasoil, pétrole lampant.",
    gas: "Gaz butane",
    gasHelp: "Bouteilles de 6 kg et 12,5 kg.",
    always: "Même quand rien ne change",
    alwaysHelp: "Sinon, seulement quand un prix monte ou baisse.",
    kinds: "Quels types d'offres",
    national: "Offres nationales",
    nationalHelp: "Concours de la fonction publique, offres sans commune précise.",
    manageReminders: "Gérer mes rappels",
    manageRemindersHelp: "Ajoutez la date d'expiration de vos papiers : nous vous prévenons 90, 30 et 7 jours avant.",
    muteChat: "Pour couper une seule conversation : ouvrez-la, puis ⋯ > Couper les notifications.",
    whenPharmacy: "Chaque samedi matin, la liste des pharmacies de garde de la semaine.",
    civicList: "Les réponses aux interpellations que vous soutenez, le suivi de vos signalements, les notes de contexte ajoutées aux publications que vous avez partagées, et, si vous êtes élu, les questions et idées qui vous sont adressées.",
    officialsList: "Les publications des élus de votre circonscription et leurs permanences en ligne.",
    // Quiet hours screen
    quietIntro: "Aucune notification sur vos écrans pendant ces heures (heure d'Abidjan). Rien n'est perdu : tout reste dans l'onglet Notifications.",
    schedule: "Programmer",
    fromH: "De",
    toH: "à",
    allowThrough: "Laisser passer",
    allowNote: "S'applique aussi quand les notifications sont en pause.",
    calls: "Les appels",
    callsHelp: "Votre téléphone sonne quand même.",
    msgsFollowing: "Les messages des comptes que je suis",
    urgent: "Les alertes urgentes de mes communes",
    // Communes screen
    communesIntro: "Les alertes, les pharmacies de garde et les offres d'emploi concernent ces communes. Personne d'autre ne voit cette liste.",
    voteCommune: "Où je vote",
    voteNone: "Non renseigné",
    others: "Autres communes",
    othersHelp: `Là où vous travaillez, où vit votre famille… ${MAX_EXTRA_COMMUNES} au plus.`,
    add: "Ajouter une commune",
    remove: "Retirer",
    full: `Vous suivez déjà ${MAX_EXTRA_COMMUNES} communes.`,
  },
  en: {
    intro: "Choose what you hear about. Everything always stays in the Notifications tab.",
    device: "This device",
    stateOn: "On for this device",
    stateOff: "Off for this device",
    on: "You get notifications here, even when POLITIQUE is closed.",
    off: "Get notifications on this device, even when POLITIQUE is closed.",
    deniedApp: "POLITIQUE notifications are off on this phone. Turn them on in Settings > Notifications > POLITIQUE, then come back here.",
    denied: "Your browser blocks notifications for this site. Allow them in the site settings (icon left of the address), then reload.",
    unsupported: "This browser does not support push notifications. Try a recent Chrome, Edge, Firefox or Safari.",
    unconfigured: "Push notifications are not available on the site yet.",
    ios: "On iPhone and iPad, notifications come through the POLITIQUE app. Sign in to the app to get them.",
    enable: "Turn on",
    disable: "Turn off here",
    test: "Send a test",
    testSent: "Test sent. It arrives in a few seconds.",
    testNone: "No device received the test. Turn notifications off and on again.",
    rerun: "Run the call setup again",
    rerunHelp: "Notifications, microphone, camera: the first-launch screen.",
    pause: "Pause",
    pauseHelp: "Nothing shows on your screens meanwhile.",
    paused: (until: string) => `Paused until ${until}`,
    resume: "Resume now",
    pause1h: "1 hour",
    pauseMorning: "Tomorrow 8 AM",
    pauseWeek: "1 week",
    quiet: "Do not disturb",
    quietOff: "Off",
    communes: "My communes",
    communesNone: "To choose",
    general: "General",
    sound: "In-app sound",
    soundHelp: "A short sound when a notification arrives while POLITIQUE is open.",
    previews: "Message previews",
    previewsHelp: "Show the text of direct messages on your devices' screens.",
    allOn: "On",
    appOnly: "In app only",
    off2: "Off",
    fromFollowing: "people you follow",
    onChange: "when a price changes",
    importantOnly: "important ones",
    error: "The setting was not saved. Try again.",
    checkTitle: "This device's check",
    checkBridge: "Link to the app",
    checkPerm: "Phone permission",
    checkToken: "Identifier from Apple or Google",
    checkSaved: "Saved on our servers",
    checkNever: "Never attempted",
    checkYes: "Yes",
    checkNo: "No",
    phoneOff: "Notifications are turned off for POLITIQUE in the phone's settings.",
    phoneLock: "Calls cannot show on the lock screen. Without this permission an incoming call is only a notification.",
    phoneBattery: "This phone closes apps in the background to save battery. To get calls and messages while POLITIQUE is closed, choose Battery, then “Unrestricted”, and allow auto-start if the phone offers it.",
    phoneFix: "Open settings",
    phoneAutostart: "On this phone, an app must also be allowed to start by itself. Without it, calls and messages only arrive when you open POLITIQUE. Switch POLITIQUE on in the “Auto-start” list.",
    phoneAutostartOpen: "Open auto-start",
    phoneAutostartDone: "Done",
    phoneAllow: "Allow",
    allow: "Allow",
    allowHelp: "In the notifications list and on the badge.",
    pushRow: "On my devices' screens",
    pushRowHelp: "Banner and sound on your phone or computer.",
    ring: "Ring my devices",
    ringHelp: "Calls only come from accounts you follow. Turned off, people can still leave you a message.",
    preview: "Preview",
    from: "From",
    everyone: "Everyone",
    following: "People I follow",
    fromNote: "Blocked or muted accounts never notify you.",
    level: "Which alerts",
    levelAll: "All of them",
    levelAllHelp: "Information, watch and urgent.",
    levelImportant: "The most important",
    levelImportantHelp: "Watch and urgent only.",
    where: "For which communes",
    whereNone: "Set your voting place or add a commune.",
    whereEdit: "Edit my communes",
    products: "Which prices",
    fuel: "Fuel",
    fuelHelp: "Petrol, diesel, kerosene.",
    gas: "Butane gas",
    gasHelp: "6 kg and 12.5 kg bottles.",
    always: "Even when nothing changes",
    alwaysHelp: "Otherwise, only when a price goes up or down.",
    kinds: "Which openings",
    national: "National openings",
    nationalHelp: "Civil service exams, openings with no set commune.",
    manageReminders: "Manage my reminders",
    manageRemindersHelp: "Add your documents' expiry dates: we tell you 90, 30 and 7 days before.",
    muteChat: "To mute one conversation only: open it, then ⋯ > Mute notifications.",
    whenPharmacy: "Every Saturday morning, the week's list of on-duty pharmacies.",
    civicList: "Answers to public questions you back, updates on your reports, context notes added to posts you shared, and, if you are an official, the questions and ideas addressed to you.",
    officialsList: "Posts from the officials for where you vote, and their online surgeries.",
    quietIntro: "No notifications on your screens during these hours (Abidjan time). Nothing is lost: everything stays in the Notifications tab.",
    schedule: "Scheduled",
    fromH: "From",
    toH: "to",
    allowThrough: "Let through",
    allowNote: "Also applies while notifications are paused.",
    calls: "Calls",
    callsHelp: "Your phone still rings.",
    msgsFollowing: "Messages from people I follow",
    urgent: "Urgent alerts in my communes",
    communesIntro: "Alerts, on-duty pharmacies and job openings are about these communes. Nobody else sees this list.",
    voteCommune: "Where I vote",
    voteNone: "Not set",
    others: "Other communes",
    othersHelp: `Where you work, where your family lives… ${MAX_EXTRA_COMMUNES} at most.`,
    add: "Add a commune",
    remove: "Remove",
    full: `You already follow ${MAX_EXTRA_COMMUNES} communes.`,
  },
};
type T = (typeof copy)[Lang];

/** Apple-style coloured tile for each kind of notification. */
const TILE: Record<Category, { icon: keyof typeof I; bg: string }> = {
  messages: { icon: "mail", bg: "#34C759" },
  calls: { icon: "phone", bg: "#30B05A" },
  replies: { icon: "reply", bg: "#0A84FF" },
  mentions: { icon: "people", bg: "#5E5CE6" },
  follows: { icon: "user", bg: "#5856D6" },
  likes: { icon: "heart", bg: "#FF375F" },
  reposts: { icon: "repost", bg: "#30B0C7" },
  following_posts: { icon: "bell", bg: "#007AFF" },
  lives: { icon: "video", bg: "#FF3B30" },
  official_posts: { icon: "landmark", bg: "#1F7A4D" },
  alerts: { icon: "alert", bg: "#FF9500" },
  pharmacies: { icon: "cross", bg: "#00A86B" },
  prices: { icon: "fuel", bg: "#FF9F0A" },
  jobs: { icon: "briefcase", bg: "#A2845E" },
  reminders: { icon: "clock", bg: "#FF453A" },
  civic: { icon: "question", bg: "#64A8D2" },
};
function Tile({ c, size = 30 }: { c: Category; size?: number }) {
  const { icon, bg } = TILE[c];
  const Icon = I[icon];
  return (
    <span aria-hidden="true" className="flex flex-none items-center justify-center rounded-[8px] text-white" style={{ width: size, height: size, background: bg }}>
      <Icon className={size > 30 ? "h-[22px] w-[22px]" : "h-[18px] w-[18px]"} filled />
    </span>
  );
}

/** What a sample notification of each kind looks like on the phone. */
const SAMPLE: Record<Lang, Record<Category, [string, string]>> = {
  fr: {
    messages: ["Awa Koné", "On se retrouve à 18 h devant la mairie ?"],
    calls: ["Awa Koné", "Appel vocal entrant"],
    replies: ["Yao Kouassi", "a répondu à votre publication : « Tout à fait d'accord »"],
    mentions: ["Mariam Traoré", "vous a mentionné : « @vous, tu as vu ça ? »"],
    follows: ["Ibrahim Diallo", "vous suit désormais"],
    likes: ["Yao Kouassi", "a aimé votre publication"],
    reposts: ["Mariam Traoré", "a republié votre publication"],
    following_posts: ["Mairie de Cocody a publié", "Travaux de voirie boulevard Latrille à partir de lundi."],
    lives: ["Mairie de Cocody est en direct", "Touchez pour regarder."],
    official_posts: ["Votre élu a publié", "Permanence en ligne jeudi à 19 h : posez vos questions."],
    alerts: ["Coupure d'eau prévue", "Riviera 3 : mardi de 8 h à 16 h, travaux de la SODECI."],
    pharmacies: ["Pharmacies de garde à Cocody", "14 pharmacies sont de garde jusqu'au samedi, 8 h. Touchez pour les numéros."],
    prices: ["Les prix changent en janvier", "Super 875 F (−30 F) · Gasoil 715 F (−10 F) · Gaz 12,5 kg 5 200 F"],
    jobs: ["Concours", "Concours de l'ENA 2027 · Fonction publique · jusqu'au 31 janvier"],
    reminders: ["Un de vos papiers arrive à expiration", "Passeport : expire dans 30 jours."],
    civic: ["Le maire a répondu", "à une interpellation que vous suivez."],
  },
  en: {
    messages: ["Awa Koné", "See you at 6 PM outside the town hall?"],
    calls: ["Awa Koné", "Incoming voice call"],
    replies: ["Yao Kouassi", "replied to your post: “Fully agree”"],
    mentions: ["Mariam Traoré", "mentioned you: “@you, did you see this?”"],
    follows: ["Ibrahim Diallo", "followed you"],
    likes: ["Yao Kouassi", "liked your post"],
    reposts: ["Mariam Traoré", "reposted your post"],
    following_posts: ["Cocody town hall posted", "Roadworks on boulevard Latrille from Monday."],
    lives: ["Cocody town hall is live", "Tap to watch."],
    official_posts: ["Your official posted", "Online surgery on Thursday at 7 PM: ask your questions."],
    alerts: ["Planned water cut", "Riviera 3: Tuesday 8 AM to 4 PM, SODECI works."],
    pharmacies: ["On-duty pharmacies in Cocody", "14 pharmacies are on duty until Saturday, 8 AM. Tap for the numbers."],
    prices: ["Prices change in January", "Petrol 875 F (−30 F) · Diesel 715 F (−10 F) · Gas 12.5 kg 5,200 F"],
    jobs: ["Exam", "ENA 2027 entrance exam · Civil service · until 31 January"],
    reminders: ["One of your documents is about to expire", "Passport: expires in 30 days."],
    civic: ["The mayor answered", "a public question you follow."],
  },
};

function Preview({ c, lang }: { c: Category; lang: Lang }) {
  const [title, body] = SAMPLE[lang][c];
  return (
    <div className="mx-4 rounded-[22px] bg-gradient-to-br from-[#1f7a4d] via-[#2f8f6a] to-[#d98a2b] p-4">
      <div className="glass-thick flex items-start gap-3 rounded-[18px] p-3 shadow-lg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icons/icon-192.png" alt="" className="h-9 w-9 flex-none rounded-[9px]" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className="line-clamp-2 text-[14px] font-semibold leading-snug text-ink">{title}</p>
            <span className="flex-none text-[12px] text-muted">{lang === "fr" ? "maintenant" : "now"}</span>
          </div>
          <p className="mt-0.5 line-clamp-3 text-[14px] leading-snug text-ink/90">{body}</p>
        </div>
      </div>
    </div>
  );
}

/** "Activé", "Dans l'app seulement", "Désactivé", with the main choice made inside. */
function summary(p: Prefs, c: Category, t: T) {
  if (c === "calls") return callsRing(p) ? t.allOn : t.off2;
  if (!inappOn(p, c)) return t.off2;
  const base = pushOn(p, c) ? t.allOn : t.appOnly;
  const o = p.options;
  const extra =
    (FROM_CATEGORIES as readonly string[]).includes(c) && o.from?.[c as (typeof FROM_CATEGORIES)[number]] === "following"
      ? t.fromFollowing
      : c === "prices" && !o.prices_always
        ? t.onChange
        : c === "alerts" && o.alerts_level === "important"
          ? t.importantOnly
          : "";
  return extra ? `${base}, ${extra}` : base;
}

function untilText(iso: string, lang: Lang) {
  const d = new Date(iso);
  const now = new Date();
  const loc = lang === "fr" ? "fr-FR" : "en-GB";
  const time = d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Abidjan" });
  const sameDay = (a: Date, b: Date) => a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
  if (sameDay(d, now)) return time;
  if (sameDay(d, new Date(now.getTime() + 86400_000))) return `${lang === "fr" ? "demain" : "tomorrow"} ${time}`;
  return `${d.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long", timeZone: "Africa/Abidjan" })} ${time}`;
}

// ------------------------------------------------------------------------------------------------
// The main screen
// ------------------------------------------------------------------------------------------------
export function NotificationSettings({ lang, initial, voteCommuneId }: { lang: Lang; initial: Prefs; voteCommuneId: number | null }) {
  const t = copy[lang];
  const labels = CATEGORY_LABELS[lang];
  const [prefs, update] = usePrefs(initial);
  const inApp = useInApp();
  const toast = useToast();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    onSaveError = () => toast({ text: t.error, error: true });
    return () => {
      onSaveError = null;
    };
  }, [toast, t.error]);
  // The pause ends by itself: the screen follows.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const paused = prefs.paused_until && Date.parse(prefs.paused_until) > now ? prefs.paused_until : null;
  const quietOn = prefs.quiet_start !== null && prefs.quiet_end !== null && prefs.quiet_start !== prefs.quiet_end;
  const hh = (h: number | null) => `${String(h ?? 0).padStart(2, "0")}:00`;
  const extra = prefs.options.communes ?? [];
  const home = voteCommuneId ? communeById.get(voteCommuneId)?.name : null;
  const communesValue = home ? (extra.length ? `${home} +${extra.length}` : home) : extra.length ? communeById.get(extra[0])?.name : t.communesNone;

  const pauseFor = (kind: "1h" | "morning" | "week") => {
    haptic("medium");
    const d = new Date();
    if (kind === "1h") d.setTime(d.getTime() + 3600_000);
    else if (kind === "week") d.setTime(d.getTime() + 7 * 86400_000 - 60_000);
    else {
      // 8:00 in Abidjan (UTC+0) tomorrow.
      d.setUTCDate(d.getUTCDate() + 1);
      d.setUTCHours(8, 0, 0, 0);
    }
    update((p) => ({ ...p, paused_until: d.toISOString() }));
  };

  return (
    <div>
      <PanelIntro>{t.intro}</PanelIntro>

      <GroupTitle>{t.device}</GroupTitle>
      <DeviceCard t={t} />

      {/* Pause, quiet hours, communes: the three things people reach for most. */}
      <div className="h-5" />
      <Group>
        {paused ? (
          <div className="flex min-h-[60px] items-center gap-3.5 px-4 py-3">
            <span aria-hidden="true" className="flex h-[30px] w-[30px] flex-none items-center justify-center rounded-[8px] bg-[#5E5CE6] text-white">
              <I.clock className="h-[18px] w-[18px]" />
            </span>
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{t.paused(untilText(paused, lang))}</span>
            <button type="button" className="btn-ghost btn-sm" onClick={() => { haptic("light"); update((p) => ({ ...p, paused_until: null })); }}>
              {t.resume}
            </button>
          </div>
        ) : (
          <div className="px-4 py-3">
            <div className="flex items-center gap-3.5">
              <span aria-hidden="true" className="flex h-[30px] w-[30px] flex-none items-center justify-center rounded-[8px] bg-[#5E5CE6] text-white">
                <I.clock className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{t.pause}</span>
                <span className="block text-[13px] text-muted">{t.pauseHelp}</span>
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 pl-[44px]">
              {(["1h", "morning", "week"] as const).map((k) => (
                <button key={k} type="button" className="rounded-full bg-paper px-2 py-2 text-[13px] font-semibold text-ink press" onClick={() => pauseFor(k)}>
                  {k === "1h" ? t.pause1h : k === "morning" ? t.pauseMorning : t.pauseWeek}
                </button>
              ))}
            </div>
          </div>
        )}
        <LinkRow
          href="#notifications-calme"
          icon={<span className="flex h-[30px] w-[30px] items-center justify-center rounded-[8px] bg-[#5856D6] text-white"><svg aria-hidden="true" viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" /></svg></span>}
          title={t.quiet}
          value={quietOn ? `${hh(prefs.quiet_start)}–${hh(prefs.quiet_end)}` : t.quietOff}
        />
        <LinkRow
          href="#notifications-communes"
          icon={<span className="flex h-[30px] w-[30px] items-center justify-center rounded-[8px] bg-[#1F7A4D] text-white"><I.pin className="h-[18px] w-[18px]" /></span>}
          title={t.communes}
          value={communesValue}
        />
      </Group>

      {CATEGORY_GROUPS.map((g) => (
        <div key={g.id}>
          <GroupTitle>{g.label[lang]}</GroupTitle>
          <Group>
            {g.items.map((c) => (
              <a key={c} href={`#notifications-${c}`} className="tap-row flex min-h-[56px] w-full items-center gap-3.5 px-4 py-2.5 text-left" onClick={() => haptic("light")}>
                <Tile c={c} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-snug">{labels[c].label}</span>
                  <span className={`block truncate text-[13px] leading-snug ${summary(prefs, c, t) === t.off2 ? "text-muted/70" : "text-muted"}`}>{summary(prefs, c, t)}</span>
                </span>
                <Chevron />
              </a>
            ))}
          </Group>
        </div>
      ))}

      <GroupTitle>{t.general}</GroupTitle>
      <Group>
        <SwitchRow
          title={t.previews}
          help={t.previewsHelp}
          checked={prefs.previews}
          onChange={(v) => update((p) => ({ ...p, previews: v }))}
        />
        <SwitchRow
          title={t.sound}
          help={t.soundHelp}
          checked={prefs.sound}
          onChange={(v) => {
            update((p) => ({ ...p, sound: v }));
            if (v) chime("message");
          }}
        />
        {inApp && (
          <button type="button" onClick={() => { haptic("light"); openAppSetup(); }} className="tap-row flex min-h-[56px] w-full items-center gap-3 px-4 py-3 text-left active:scale-100">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-semibold">{t.rerun}</span>
              <span className="mt-0.5 block text-[13px] text-muted">{t.rerunHelp}</span>
            </span>
            <Chevron />
          </button>
        )}
      </Group>
    </div>
  );
}

function DeviceCard({ t }: { t: T }) {
  const inApp = useInApp();
  const [device, setDevice] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    void pushState().then(setDevice);
    const again = (e: Event) => (e as CustomEvent<{ from?: string }>).detail?.from === "setup" && void pushState().then(setDevice);
    window.addEventListener("politique:prefs", again);
    return () => window.removeEventListener("politique:prefs", again);
  }, []);
  const statusText = device === "on" ? t.on : device === "denied" ? (isNativeApp() ? t.deniedApp : t.denied) : device === "unsupported" ? t.unsupported : device === "unconfigured" ? t.unconfigured : device === "ios-needs-install" ? t.ios : t.off;
  const dot = device === "on" ? "bg-green" : device === "denied" || device === "unsupported" ? "bg-orange" : "bg-muted/60";
  return (
    <Group>
      <div className="px-4 py-4">
        <div className="flex items-start gap-3">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-[15px] font-semibold">
              <span aria-hidden="true" className={`h-2.5 w-2.5 flex-none rounded-full ${device === null ? "bg-line" : dot}`} />
              {device === null ? "…" : device === "on" ? t.stateOn : t.stateOff}
            </span>
            <span className="mt-1 block text-[14px] leading-relaxed text-muted">{device === null ? "" : statusText}</span>
          </span>
          {(device === "default" || device === "off") && (
            <button
              type="button"
              className="btn-primary btn-sm flex-none"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setDevice(await enablePush().catch(() => "off" as PushState));
                setBusy(false);
              }}
            >
              {t.enable}
            </button>
          )}
        </div>
        {device === "on" && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const r = await sendTestNotification().catch(() => ({ ok: false, sent: 0, configured: true }));
                toast({ text: r.ok ? t.testSent : r.configured ? t.testNone : t.unconfigured, error: !r.ok });
                setBusy(false);
              }}
            >
              {t.test}
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setDevice(await disablePush().catch(() => "on" as PushState));
                setBusy(false);
              }}
            >
              {t.disable}
            </button>
          </div>
        )}
        {/* Inside the app: why this phone does or does not receive anything. */}
        {inApp && <AndroidPhoneCheck t={t} />}
        {inApp && <DeviceCheck t={t} />}
      </div>
    </Group>
  );
}

// ------------------------------------------------------------------------------------------------
// One kind of notification
// ------------------------------------------------------------------------------------------------
/** A choice among a few, with a check mark on the one chosen, as a phone's own settings do. */
function ChoiceRow({ title, help, checked, onPick }: { title: string; help?: string; checked: boolean; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={checked} onClick={() => { haptic("selection"); onPick(); }} className="tap-row flex min-h-[52px] w-full items-center gap-3 px-4 py-3 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-snug">{title}</span>
        {help && <span className="mt-0.5 block text-[13px] leading-snug text-muted">{help}</span>}
      </span>
      <svg aria-hidden="true" viewBox="0 0 24 24" className={`h-5 w-5 flex-none text-green ${checked ? "" : "invisible"}`} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
    </button>
  );
}

/** A box ticked or not, for "several of these" lists (kinds of openings). */
function CheckRow({ title, checked, onChange }: { title: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} onClick={() => { haptic("selection"); onChange(!checked); }} className="tap-row flex min-h-[48px] w-full items-center gap-3 px-4 py-2.5 text-left">
      <span className="min-w-0 flex-1 text-[15px] font-semibold">{title}</span>
      <svg aria-hidden="true" viewBox="0 0 24 24" className={`h-5 w-5 flex-none text-green ${checked ? "" : "invisible"}`} fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
    </button>
  );
}

export function CategorySettings({ c, lang, initial, voteCommuneId }: { c: Category; lang: Lang; initial: Prefs; voteCommuneId: number | null }) {
  const t = copy[lang];
  const label = CATEGORY_LABELS[lang][c];
  const [prefs, update] = usePrefs(initial);
  const o = prefs.options;
  const allowed = c === "calls" ? callsRing(prefs) : inappOn(prefs, c);
  const setInapp = (v: boolean) => update((p) => ({ ...p, inapp: { ...p.inapp, [c]: v } }));
  const setPush = (v: boolean) => update((p) => ({ ...p, push: { ...p.push, [c]: v } }));
  const homes = [voteCommuneId, ...(o.communes ?? [])].filter((x): x is number => Boolean(x)).map((id) => communeById.get(id)?.name).filter(Boolean);

  return (
    <div>
      <div className="flex items-center gap-3 px-5 pb-1 pt-5">
        <Tile c={c} size={40} />
        <p className="text-[14px] leading-snug text-muted">{label.help}</p>
      </div>

      <div className="h-4" />
      <Group>
        {c === "calls" ? (
          <SwitchRow
            title={t.ring}
            help={t.ringHelp}
            checked={allowed}
            onChange={(v) => update((p) => ({ ...p, inapp: { ...p.inapp, calls: true }, push: { ...p.push, calls: v } }))}
          />
        ) : (
          <>
            <SwitchRow title={t.allow} help={t.allowHelp} checked={allowed} onChange={setInapp} />
            <SwitchRow title={t.pushRow} help={t.pushRowHelp} checked={allowed && pushOn(prefs, c)} disabled={!allowed} onChange={setPush} />
          </>
        )}
      </Group>

      {allowed && (
        <>
          <GroupTitle>{t.preview}</GroupTitle>
          <Preview c={c} lang={lang} />
        </>
      )}

      {allowed && (FROM_CATEGORIES as readonly string[]).includes(c) && (
        <>
          <GroupTitle>{t.from}</GroupTitle>
          <Group>
            {(["everyone", "following"] as From[]).map((f) => (
              <ChoiceRow
                key={f}
                title={f === "everyone" ? t.everyone : t.following}
                checked={(o.from?.[c as (typeof FROM_CATEGORIES)[number]] ?? "everyone") === f}
                onPick={() => update((p) => withOptions(p, { from: { ...p.options.from, [c]: f } }))}
              />
            ))}
          </Group>
          <GroupNote>{t.fromNote}</GroupNote>
        </>
      )}

      {allowed && c === "alerts" && (
        <>
          <GroupTitle>{t.level}</GroupTitle>
          <Group>
            <ChoiceRow title={t.levelAll} help={t.levelAllHelp} checked={(o.alerts_level ?? "all") === "all"} onPick={() => update((p) => withOptions(p, { alerts_level: "all" }))} />
            <ChoiceRow title={t.levelImportant} help={t.levelImportantHelp} checked={o.alerts_level === "important"} onPick={() => update((p) => withOptions(p, { alerts_level: "important" }))} />
          </Group>
        </>
      )}

      {allowed && c === "prices" && (
        <>
          <GroupTitle>{t.products}</GroupTitle>
          <Group>
            <SwitchRow title={t.fuel} help={t.fuelHelp} checked={o.prices_fuel ?? true} onChange={(v) => update((p) => withOptions(p, { prices_fuel: v }))} />
            <SwitchRow title={t.gas} help={t.gasHelp} checked={o.prices_gas ?? true} onChange={(v) => update((p) => withOptions(p, { prices_gas: v }))} />
            <SwitchRow title={t.always} help={t.alwaysHelp} checked={o.prices_always ?? false} onChange={(v) => update((p) => withOptions(p, { prices_always: v }))} />
          </Group>
        </>
      )}

      {allowed && c === "jobs" && (
        <>
          <GroupTitle>{t.kinds}</GroupTitle>
          <Group>
            {OPPORTUNITY_KINDS.map((k) => {
              const kinds = o.jobs_kinds ?? [...OPPORTUNITY_KINDS];
              return (
                <CheckRow
                  key={k}
                  title={OPPORTUNITY_LABEL[k][lang]}
                  checked={kinds.includes(k)}
                  onChange={(v) => {
                    const next = v ? [...kinds, k] : kinds.filter((x) => x !== k);
                    update((p) => withOptions(p, { jobs_kinds: OPPORTUNITY_KINDS.filter((x) => next.includes(x)) }));
                  }}
                />
              );
            })}
          </Group>
          <div className="h-4" />
          <Group>
            <SwitchRow title={t.national} help={t.nationalHelp} checked={o.jobs_national ?? true} onChange={(v) => update((p) => withOptions(p, { jobs_national: v }))} />
          </Group>
        </>
      )}

      {allowed && (c === "alerts" || c === "pharmacies" || c === "jobs") && (
        <>
          <GroupTitle>{t.where}</GroupTitle>
          <Group>
            <LinkRow href="#notifications-communes" title={homes.length ? homes.join(", ") : t.whereNone} help={t.whereEdit} />
          </Group>
          {c === "pharmacies" && <GroupNote>{t.whenPharmacy}</GroupNote>}
        </>
      )}

      {c === "reminders" && (
        <>
          <div className="h-5" />
          <Group>
            <LinkRow href="/demarches/rappels" title={t.manageReminders} help={t.manageRemindersHelp} />
          </Group>
        </>
      )}
      {c === "messages" && <GroupNote>{t.muteChat}</GroupNote>}
      {c === "civic" && <GroupNote>{t.civicList}</GroupNote>}
      {c === "official_posts" && <GroupNote>{t.officialsList}</GroupNote>}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// Do not disturb
// ------------------------------------------------------------------------------------------------
const hours = Array.from({ length: 24 }, (_, h) => h);

export function QuietSettings({ lang, initial }: { lang: Lang; initial: Prefs }) {
  const t = copy[lang];
  const [prefs, update] = usePrefs(initial);
  const on = prefs.quiet_start !== null && prefs.quiet_end !== null;
  const allow = prefs.options.quiet_allow ?? {};
  const setAllow = (k: "calls" | "following_messages" | "urgent", v: boolean) => update((p) => withOptions(p, { quiet_allow: { ...p.options.quiet_allow, [k]: v } }));
  return (
    <div>
      <PanelIntro>{t.quietIntro}</PanelIntro>
      <div className="h-3" />
      <Group>
        <SwitchRow title={t.schedule} checked={on} onChange={(v) => update((p) => ({ ...p, quiet_start: v ? 22 : null, quiet_end: v ? 7 : null }))} />
        {on && (
          <div className="flex items-center gap-2 px-4 py-3 text-[15px]">
            <span className="text-muted">{t.fromH}</span>
            <select aria-label={t.fromH} className="select !h-10 !w-auto" value={prefs.quiet_start ?? 22} onChange={(e) => update((p) => ({ ...p, quiet_start: Number(e.target.value) }))}>
              {hours.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
            </select>
            <span className="text-muted">{t.toH}</span>
            <select aria-label={t.toH} className="select !h-10 !w-auto" value={prefs.quiet_end ?? 7} onChange={(e) => update((p) => ({ ...p, quiet_end: Number(e.target.value) }))}>
              {hours.map((h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}
            </select>
          </div>
        )}
      </Group>

      <GroupTitle>{t.allowThrough}</GroupTitle>
      <Group>
        <SwitchRow title={t.calls} help={t.callsHelp} checked={allow.calls ?? true} onChange={(v) => setAllow("calls", v)} />
        <SwitchRow title={t.msgsFollowing} checked={allow.following_messages ?? false} onChange={(v) => setAllow("following_messages", v)} />
        <SwitchRow title={t.urgent} checked={allow.urgent ?? true} onChange={(v) => setAllow("urgent", v)} />
      </Group>
      <GroupNote>{t.allowNote}</GroupNote>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
// My communes
// ------------------------------------------------------------------------------------------------
const sorted = [...communes].sort((a, b) => a.name.localeCompare(b.name, "fr"));

export function CommuneSettings({ lang, initial, voteCommuneId }: { lang: Lang; initial: Prefs; voteCommuneId: number | null }) {
  const t = copy[lang];
  const [prefs, update] = usePrefs(initial);
  const extra = (prefs.options.communes ?? []).filter((id) => id !== voteCommuneId);
  const setExtra = (list: number[]) => update((p) => withOptions(p, { communes: list }));
  return (
    <div>
      <PanelIntro>{t.communesIntro}</PanelIntro>
      <GroupTitle>{t.voteCommune}</GroupTitle>
      <Group>
        <LinkRow href="#vote" title={voteCommuneId ? communeById.get(voteCommuneId)?.name ?? t.voteNone : t.voteNone} help={lang === "fr" ? "Visible par vous seul" : "Only you can see it"} />
      </Group>

      <GroupTitle>{t.others}</GroupTitle>
      <Group>
        {extra.map((id) => (
          <div key={id} className="flex min-h-[52px] items-center gap-3 px-4 py-2.5">
            <span className="min-w-0 flex-1 text-[15px] font-semibold">{communeById.get(id)?.name}</span>
            <button type="button" className="text-[14px] font-semibold text-[#E5484D] press" onClick={() => { haptic("light"); setExtra(extra.filter((x) => x !== id)); }}>
              {t.remove}
            </button>
          </div>
        ))}
        {extra.length < MAX_EXTRA_COMMUNES ? (
          <label className="flex min-h-[52px] items-center gap-3 px-4 py-2.5">
            <span aria-hidden="true" className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-green text-white">
              <I.plus className="h-4 w-4" />
            </span>
            <select
              aria-label={t.add}
              className="min-w-0 flex-1 appearance-none bg-transparent text-[16px] font-semibold text-green-deep outline-none sm:text-[15px]"
              value=""
              onChange={(e) => {
                const id = Number(e.target.value);
                if (!id) return;
                haptic("selection");
                setExtra([...extra, id]);
              }}
            >
              <option value="">{t.add}</option>
              {sorted.filter((c) => c.id !== voteCommuneId && !extra.includes(c.id)).map((c) => (
                <option key={c.id} value={c.id}>{placeName(c.name, lang)}</option>
              ))}
            </select>
          </label>
        ) : (
          <p className="px-4 py-3 text-[14px] text-muted">{t.full}</p>
        )}
      </Group>
      <GroupNote>{t.othersHelp}</GroupNote>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------
/**
 * The app's own notification check. A phone that never registered used to look exactly like one
 * that did, which is how every app install stayed invisible to Apple and Google unnoticed.
 */
function DeviceCheck({ t }: { t: T }) {
  const [last, setLast] = useState<PushAttempt | null | undefined>(undefined);
  useEffect(() => {
    setLast(pushDiagnostics());
  }, []);
  if (last === undefined) return null;
  const bridge = typeof window !== "undefined" && Boolean((window as unknown as { Capacitor?: unknown }).Capacitor);
  const rows: [string, string][] = [
    [t.checkBridge, bridge ? t.checkYes : t.checkNo],
    [t.checkPerm, last ? last.permission : t.checkNever],
    [t.checkToken, last ? (last.token ? t.checkYes : t.checkNo) : t.checkNever],
    [t.checkSaved, last ? (last.saved ? t.checkYes : t.checkNo) : t.checkNever],
  ];
  return (
    <div className="mt-4 rounded-xl bg-paper p-3">
      <p className="text-[13px] font-semibold">{t.checkTitle}</p>
      <dl className="mt-2 flex flex-col gap-1">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 text-[13px]">
            <dt className="text-muted">{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {last?.error && <p className="mt-2 break-all text-[12px] text-muted">{last.error}</p>}
    </div>
  );
}


/** The member said auto-start is on (nothing on the phone can confirm it). */
const AUTOSTART_DONE = "android-autostart-done";

/** Phone makers whose battery savers close apps in the background, calls and messages included. */
const STRICT_MAKERS = /xiaomi|redmi|poco|tecno|infinix|itel|oppo|realme|vivo|huawei|honor|oneplus/i;

/**
 * Android only: what the phone itself holds back, each with the button that opens the right page
 * of its settings (PolitiqueShell.info and openSettings, mobile/android). Nothing is shown when
 * all is well, on iPhone, or in an Android build from before this check. It is read again each time
 * the app comes back to the front, so a line goes as soon as its setting is changed.
 */
function AndroidPhoneCheck({ t }: { t: T }) {
  const [info, setInfo] = useState<{ notifications: boolean; fullScreen: boolean; batteryUnrestricted: boolean; maker: string; autostart?: boolean } | null>(null);
  // Android cannot tell whether auto-start is on: the line stays until the member says it is done.
  const [autostartDone, setAutostartDone] = useState(true);
  useEffect(() => {
    try {
      setAutostartDone(localStorage.getItem(AUTOSTART_DONE) === "1");
    } catch {}
  }, []);
  useEffect(() => {
    let gone = false;
    const read = () =>
      void androidShell()
        .then((a) => a?.shell.info())
        .then((i) => !gone && i && setInfo(i))
        .catch(() => {});
    const onShow = () => document.visibilityState === "visible" && read();
    read();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onShow);
    };
  }, []);
  if (!info) return null;
  const open = (page: "notifications" | "fullscreen" | "autostart" | "") => void androidShell().then((a) => a?.shell.openSettings({ page }).catch(() => {}));
  const rows: { text: string; label: string; page: "notifications" | "fullscreen" | "autostart" | "" }[] = [];
  if (!info.notifications) rows.push({ text: t.phoneOff, label: t.phoneFix, page: "notifications" });
  if (!info.fullScreen) rows.push({ text: t.phoneLock, label: t.phoneAllow, page: "fullscreen" });
  if (!info.batteryUnrestricted && STRICT_MAKERS.test(info.maker)) rows.push({ text: t.phoneBattery, label: t.phoneFix, page: "" });
  if (info.autostart && !autostartDone) rows.push({ text: t.phoneAutostart, label: t.phoneAutostartOpen, page: "autostart" });
  if (!rows.length) return null;
  return (
    <div className="mt-4 flex flex-col gap-3">
      {rows.map((r) => (
        <div key={r.page || "battery"} className="rounded-xl bg-orange/10 p-3">
          <p className="text-[14px] leading-snug">{r.text}</p>
          <button type="button" className="btn-ghost btn-sm mt-2" onClick={() => open(r.page)}>
            {r.label}
          </button>
          {r.page === "autostart" && (
            <button
              type="button"
              className="btn-ghost btn-sm ml-2 mt-2"
              onClick={() => {
                try {
                  localStorage.setItem(AUTOSTART_DONE, "1");
                } catch {}
                setAutostartDone(true);
              }}
            >
              {t.phoneAutostartDone}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
