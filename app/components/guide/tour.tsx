"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useContext } from "react";
import { CallFx } from "./call-fx";
import { setLanguage } from "@/lib/actions";
import { useBack } from "@/lib/back";
import { haptic } from "@/lib/haptics";
import { rememberLang } from "../lang-switch";
import { isNativeApp } from "@/lib/native";
import { afterActions } from "@/lib/nav-settle";
import { saveTourPlace, type GuideOffice, type TourVariant } from "@/lib/guide";
import { officeChapters, officePlaces, officePlan, teamPlan } from "./office-tour";
import { goTo } from "../shell/accounts";
import { I } from "../ui/icons";
import { AppIcon, Confetti, Emoji, FINGER, FingerDot, Skyline, type Finger } from "./sim";
import { CallScene, LiveScene, WidgetScene, type SceneProps } from "./scenes";
import { BaroDemo, ChatDemo, ComposeDemo, DEMO_H, DEMO_W, IdeaDemo, InterpelDemo, LibraryDemo, PromiseDemo, ReactDemo, ReportDemo, StepsDemo } from "./tour-demos";

/**
 * The guided tour: a walk across the real app (Ulrich, 2026-12-06).
 *
 * Nothing here is a screenshot. The tour runs over the app itself: it dims the screen, lights up
 * the part it is talking about, and a card next to it explains what it is for and plays a short
 * film of the action being done (interpeller, signaler, publier...). To change screen it does what
 * a member would do: a finger glides to the real tab or menu entry and taps it, so people see the
 * way there and not only the destination.
 *
 * A step names its screen (`path`) and what to light up (`target`, a selector; the pages carry
 * `data-tour` marks for it). Everything is forgiving: a target that is not there (an empty feed, a
 * narrower layout) just gives a centred card, and a tap that does not take is followed by a plain
 * change of screen.
 */

export type TourEnd = "done" | "skip" | "never";
type Film = (p: SceneProps) => React.ReactNode;
export type TourStep = Step;
type Step = {
  id: string;
  /** Index in the chapters, -1 for the welcome and the last card. */
  chapter: number;
  kind?: "hero" | "finish";
  /** The screen it is shown on. The tour goes there by itself, tapping the real menus. */
  path?: string;
  /** A screen inside it, by its #anchor (the settings' screens): opened by tapping its row. */
  hash?: string;
  /** What is lit up: the first of these selectors that is on screen. */
  target?: string;
  /** What is scrolled into view, when that is more than what is lit (a button and its section). */
  frame?: string;
  /** Room left around the target, in the light. */
  pad?: number;
  title: string;
  body: string;
  tip?: string;
  /** A 300 × 168 film of the action, in the card. */
  demo?: Film;
  /** A film on a drawn phone, for what cannot be shown on the page (a call, the home screen). */
  film?: Film;
};
type Side = "bottom" | "top" | "center" | "aside";

const mark = (name: string) => `[data-tour="${name}"]`;

function chapters(fr: boolean): { icon: keyof typeof I; name: string }[] {
  return [
    { icon: "home", name: fr ? "Le fil" : "The feed" },
    { icon: "search", name: fr ? "Explorer" : "Explore" },
    { icon: "video", name: fr ? "En direct" : "Live" },
    { icon: "landmark", name: fr ? "Ma commune" : "My commune" },
    { icon: "mail", name: fr ? "Messages et appels" : "Messages and calls" },
    { icon: "book", name: fr ? "Ressources" : "Resources" },
    { icon: "user", name: fr ? "Votre espace" : "Your space" },
  ];
}

/** The name of each screen, for "En route vers…". */
function places(fr: boolean): Record<string, string> {
  return {
    "/accueil": fr ? "Accueil" : "Home",
    "/explorer": fr ? "Explorer" : "Explore",
    "/direct": fr ? "En direct" : "Live",
    "/ma-commune": fr ? "Ma commune" : "My commune",
    "/messages": "Messages",
    "/decouvertes": fr ? "Découvertes" : "Discoveries",
    "/demarches": fr ? "Démarches" : "Procedures",
    "/demarches/emplois": fr ? "Emplois" : "Jobs",
    "/bibliotheque": fr ? "Bibliothèque" : "Library",
  };
}

function plan(fr: boolean, name: string, app: boolean, callFx: boolean): Step[] {
  const t = (f: string, e: string) => (fr ? f : e);
  const steps: Step[] = [
    {
      id: "welcome",
      chapter: -1,
      kind: "hero",
      title: name ? t(`${name}, faisons le tour ensemble`, `${name}, let's take the tour`) : t("Faisons le tour ensemble", "Let's take the tour"),
      body: t(
        "En trois minutes, voyez tout ce que POLITIQUE vous permet de faire : parler à vos élus, signaler un problème dans votre commune, faire vos démarches, lire vos lois. On vous emmène d'écran en écran.",
        "In three minutes, see everything POLITIQUE lets you do: talk to your officials, report a problem in your commune, do your paperwork, read your laws. We take you from screen to screen.",
      ),
    },

    // 1. The feed
    {
      id: "feed",
      chapter: 0,
      path: "/accueil",
      target: mark("feed-tabs"),
      pad: 0,
      title: t("Votre fil d'actualité", "Your feed"),
      body: t(
        "« Pour vous » réunit ce qui compte près de chez vous, « Abonnements » ne montre que les comptes que vous suivez, « En direct » montre qui est en direct maintenant, « Découvertes » vous fait visiter les communes. Glissez à gauche ou à droite pour passer de l'un à l'autre. La barre se retire quand vous descendez et revient dès que vous remontez.",
        "“For you” gathers what matters near you, “Following” only shows the accounts you follow, “Live” shows who is live right now, “Discoveries” takes you round the communes. Swipe left or right to switch. The bar steps aside as you scroll down and comes back as soon as you scroll up.",
      ),
      tip: t("Tirez vers le bas : le logo s'anime et le fil se met à jour", "Pull down: the logo comes alive and the feed refreshes"),
    },
    {
      id: "bell",
      chapter: 0,
      path: "/accueil",
      // Phones: the picture that opens the menu, where the notifications are. Computers: the sidebar row.
      target: `${mark("tab-menu")}, ${mark("nav/notifications")}`,
      title: t("Ne manquez rien", "Never miss a thing"),
      body: t(
        "Vos notifications rassemblent les réponses, les mentions, les nouveaux abonnés et les réponses de vos élus. Sur téléphone, elles sont dans le menu, sous votre photo : un chiffre orange sur la photo dit combien sont nouvelles. Vous choisissez ce qui vous est notifié dans Paramètres.",
        "Your notifications gather replies, mentions, new followers and answers from your officials. On a phone they are in the menu, under your picture: an orange number on the picture says how many are new. You choose what you are notified about in Settings.",
      ),
    },
    {
      id: "post",
      chapter: 0,
      path: "/accueil",
      target: "article.feed-item",
      pad: 0,
      title: t("Réagissez aux publications", "React to posts"),
      body: t(
        "Répondez, repartagez, aimez, enregistrez pour plus tard. Le menu ⋯ sert à partager, proposer une note de contexte ou signaler un contenu.",
        "Reply, repost, like, save for later. The ⋯ menu lets you share, propose a context note or report content.",
      ),
      tip: t("Touchez une publication pour lire les réponses", "Tap a post to read the replies"),
      demo: (p) => <ReactDemo {...p} />,
    },
    {
      id: "compose",
      chapter: 0,
      path: "/accueil",
      target: mark("compose"),
      title: t("Publiez en quelques secondes", "Post in seconds"),
      body: t(
        "Ce bouton ouvre la rédaction. Écrivez, ajoutez une photo, une vidéo ou un sondage, et rattachez votre message à une commune pour que ses habitants le voient.",
        "This button opens the composer. Write, add a photo, a video or a poll, and attach your post to a commune so its residents see it.",
      ),
      demo: (p) => <ComposeDemo {...p} />,
    },

    // 2. Explore
    {
      id: "search",
      chapter: 1,
      path: "/explorer",
      target: 'form[role="search"]',
      title: t("Une seule recherche pour tout", "One search for everything"),
      body: t(
        "Personnes, élus, publications, hashtags : tapez un mot, tout arrive au même endroit, et glissez d'un onglet de résultats à l'autre. En dessous, les tendances du moment, les élus et des comptes à suivre.",
        "People, officials, posts, hashtags: type a word and it all comes up in one place, and swipe from one tab of results to the next. Below, what is trending, officials and accounts to follow.",
      ),
      tip: t("Les onglets se glissent presque partout dans l'app", "Tabs swipe almost everywhere in the app"),
    },

    // 3. Live
    {
      id: "live",
      chapter: 2,
      path: "/direct",
      target: mark("live-tabs"),
      pad: 0,
      title: t("Regardez et passez en direct", "Watch and go live"),
      body: t(
        "Ici, ceux qui sont en direct maintenant et les directs terminés. Pour lancer le vôtre : Publier, puis la caméra rouge. Vos abonnés sont prévenus, les spectateurs commentent et envoient des cœurs, et vous pouvez inviter jusqu'à 3 personnes à l'écran. Rien n'est enregistré.",
        "Here, who is live right now and the lives that just ended. To start yours: Post, then the red camera. Your followers are told, viewers comment and send hearts, and you can invite up to 3 people on screen. Nothing is recorded.",
      ),
      tip: t("Spectateur ? Touchez la caméra pour demander à participer", "Watching? Tap the camera to ask to join"),
      film: (p) => <LiveScene {...p} />,
    },

    // 4. My commune
    {
      id: "today",
      chapter: 3,
      path: "/ma-commune",
      target: mark("commune-today"),
      pad: 0,
      title: t("Votre commune, aujourd'hui", "Your commune, today"),
      body: t(
        "Alertes en cours, pharmacies de garde, prix officiels du mois, numéros d'urgence, emplois et concours : tout ce qui sert au quotidien, à jour pour votre commune.",
        "Current alerts, on-duty pharmacies, this month's official prices, emergency numbers, jobs and exams: everything useful day to day, up to date for your commune.",
      ),
      tip: t("Votre lieu de vote reste privé", "Your voting place stays private"),
    },
    {
      id: "interpeller",
      chapter: 3,
      path: "/ma-commune",
      target: mark("commune-elus"),
      pad: 0,
      title: t("Interpellez vos élus", "Ask your officials"),
      body: t(
        "Voici les élus de l'endroit où vous votez. Ouvrez une fiche, touchez « Interpeller » et posez votre question en public. Les voisins la soutiennent, l'élu répond devant tout le monde.",
        "These are the officials for where you vote. Open a profile, tap “Ask” and put your question in public. Neighbours back it, and the official answers in front of everyone.",
      ),
      demo: (p) => <InterpelDemo {...p} />,
    },
    {
      id: "promises",
      chapter: 3,
      path: "/ma-commune",
      target: mark("commune-elus"),
      pad: 0,
      title: t("Suivez leurs promesses", "Track their promises"),
      body: t(
        "Sur la fiche de chaque élu : ses promesses, de « annoncée » à « tenue », avec leur source. Et ses permanences en ligne, où il répond en direct aux questions des habitants.",
        "On each official's page: their promises, from “announced” to “kept”, with the source. And their live sessions, where they answer residents' questions in real time.",
      ),
      demo: (p) => <PromiseDemo {...p} />,
    },
    {
      id: "report",
      chapter: 3,
      path: "/ma-commune",
      target: mark("commune-report"),
      frame: mark("commune-ideas"),
      title: t("Signalez un problème", "Report a problem"),
      body: t(
        "Nid-de-poule, lampadaire éteint, ordures : choisissez la catégorie, ajoutez une photo et le lieu. La mairie le voit, et vous êtes prévenu à chaque étape, jusqu'à « Résolu ».",
        "Pothole, broken street light, rubbish: pick the category, add a photo and the place. The town hall sees it, and you are told at every step, until “Fixed”.",
      ),
      demo: (p) => <ReportDemo {...p} />,
    },
    {
      id: "ideas",
      chapter: 3,
      path: "/ma-commune",
      target: mark("commune-ideas"),
      pad: 0,
      title: t("Proposez vos idées", "Share your ideas"),
      body: t(
        "Une idée pour améliorer la commune ? Publiez-la dans la boîte à idées. Les habitants soutiennent les meilleures, qui montent en tête, et la mairie y répond.",
        "An idea to improve the commune? Post it in the idea box. Residents back the best ones, which rise to the top, and the town hall answers.",
      ),
      demo: (p) => <IdeaDemo {...p} />,
    },
    {
      id: "barometer",
      chapter: 3,
      path: "/ma-commune",
      target: mark("commune-barometer"),
      title: t("Donnez votre avis chaque mois", "Have your say every month"),
      body: t(
        "Le baromètre pose une question à tout le pays chaque mois. Personne ne voit votre vote, et vous comparez les résultats de votre commune à ceux du pays.",
        "The barometer asks the whole country one question a month. Nobody sees your vote, and you compare your commune's results with the country's.",
      ),
      demo: (p) => <BaroDemo {...p} />,
    },

    // 5. Messages and calls
    {
      id: "messages",
      chapter: 4,
      path: "/messages",
      target: mark("dm-new"),
      title: t("Discutez en privé", "Chat in private"),
      body: t(
        "Écrivez à n'importe quel membre : texte, photos, messages vocaux, stickers, GIF et réactions. Une coche : envoyé ; deux : reçu ; deux en vert : lu. Maintenez un message pour le modifier ou le supprimer. Touchez ce crayon pour commencer.",
        "Write to any member: text, photos, voice messages, stickers, GIFs and reactions. One tick: sent; two: delivered; two in green: read. Hold a message to edit or delete it. Tap this pencil to start.",
      ),
      demo: (p) => <ChatDemo {...p} />,
    },
    {
      id: "calls",
      chapter: 4,
      path: "/messages",
      title: t("Appelez gratuitement, en voix ou en vidéo", "Call for free, voice or video"),
      body: t(
        `Depuis une conversation, touchez le téléphone ou la caméra. Réactions en direct,${callFx ? " effets vidéo," : ""} appels de groupe jusqu'à 8, le tout chiffré de bout en bout. Seules les personnes que vous suivez peuvent vous appeler.`,
        `From a conversation, tap the phone or the camera. Live reactions,${callFx ? " video effects," : ""} group calls of up to 8, all end-to-end encrypted. Only people you follow can call you.`,
      ),
      film: (p) => <CallScene {...p} />,
    },

    // 6. Resources
    {
      id: "discover",
      chapter: 5,
      path: "/decouvertes",
      target: mark("discover"),
      pad: 0,
      title: t("Découvrez chaque commune", "Discover every commune"),
      body: t(
        "Sites à visiter, culture, saveurs, fêtes, produits du terroir : chaque commune du pays a sa vitrine. Cherchez la vôtre, ou parcourez le pays par district.",
        "Sights, culture, flavours, festivals, local products: every commune in the country has its showcase. Search for yours, or browse the country by district.",
      ),
    },
    {
      id: "procedures",
      chapter: 5,
      path: "/demarches",
      target: mark("demarches-top"),
      pad: 0,
      title: t("Vos démarches, pas à pas", "Your paperwork, step by step"),
      body: t(
        "Carte d'identité, passeport, casier judiciaire, certificat de nationalité… Chaque fiche dit où aller, quoi apporter, combien ça coûte, et renvoie au site officiel.",
        "ID card, passport, criminal record, nationality certificate… Each page says where to go, what to bring, what it costs, and links to the official site.",
      ),
      demo: (p) => <StepsDemo {...p} />,
    },
    {
      id: "tools",
      chapter: 5,
      path: "/demarches",
      target: mark("demarches-tools"),
      pad: 0,
      title: t("Rappels et élections", "Reminders and elections"),
      body: t(
        "« Mes rappels » vous prévient avant l'expiration de vos papiers. « Élections » vous aide à vérifier votre inscription sur la liste électorale. Et « Emplois », que voici.",
        "“Reminders” warns you before your papers expire. “Elections” helps you check you are on the electoral list. And “Jobs”, coming next.",
      ),
    },
    {
      id: "jobs",
      chapter: 5,
      path: "/demarches/emplois",
      target: mark("jobs"),
      pad: 0,
      title: t("Trouvez un emploi, un concours", "Find a job, an exam"),
      body: t(
        "Des centaines d'offres relues chaque jour, chacune avec sa source : emplois, concours, stages, formations, bourses. Cherchez par métier et par commune, enregistrez une offre, postulez en un geste.",
        "Hundreds of offers re-read every day, each with its source: jobs, exams, internships, training, scholarships. Search by trade and commune, save an offer, apply in one gesture.",
      ),
      tip: t("Sur l'accueil, balayez tout à droite : les emplois sont le dernier panneau. Vous recrutez ? Publiez vos offres avec un compte vérifié.", "On home, swipe all the way right: jobs are the last panel. Hiring? Post offers with a verified account."),
    },
    {
      id: "library",
      chapter: 5,
      path: "/bibliotheque",
      target: mark("library"),
      pad: 0,
      title: t("Vos droits, vos lois", "Your rights, your laws"),
      body: t(
        "La Constitution et les grands textes du pays, à lire en ligne ou à télécharger en PDF, avec le lien vers chaque texte officiel.",
        "The Constitution and the country's main laws, to read online or download as PDFs, with a link to each official text.",
      ),
      demo: (p) => <LibraryDemo {...p} />,
    },

    // 7. Your space
    {
      id: "account",
      chapter: 6,
      target: `${mark("tab-menu")}, ${mark("nav/parametres")}`,
      title: t("Votre espace", "Your space"),
      body: t(
        "Votre photo ouvre le menu : profil, signets, notifications, paramètres. Dans Paramètres, réglez la langue, le thème clair ou sombre, vos notifications et votre confidentialité.",
        "Your picture opens the menu: profile, bookmarks, notifications, settings. In Settings, choose the language, light or dark theme, your notifications and your privacy.",
      ),
      tip: t("Cette visite reste dans Paramètres › Aide", "This tour stays in Settings › Help"),
    },
  ];
  if (app) {
    steps.push({
      id: "phone",
      chapter: 6,
      title: t("POLITIQUE sur votre écran d'accueil", "POLITIQUE on your home screen"),
      body: t(
        "Ajoutez le widget « Ma commune » : alertes, pharmacies, prix, élus et échéances, sans ouvrir l'app. Vous pouvez aussi partager une photo vers POLITIQUE depuis n'importe quelle app, ou dire « Dis Siri, publier sur POLITIQUE ».",
        "Add the “My commune” widget: alerts, pharmacies, prices, officials and deadlines, without opening the app. You can also share a photo to POLITIQUE from any app, or say “Hey Siri, post on POLITIQUE”.",
      ),
      tip: t("Appui long sur l'écran d'accueil › + › POLITIQUE", "Long-press the home screen › + › POLITIQUE"),
      film: (p) => <WidgetScene {...p} />,
    });
  }
  steps.push({
    id: "finish",
    chapter: -1,
    kind: "finish",
    title: t("Vous savez tout !", "You know it all!"),
    body: t("À vous de jouer. Par quoi voulez-vous commencer ?", "Over to you. Where would you like to start?"),
  });
  return steps;
}

/** The last card's three ways to start, for each tour. */
function finishActions(fr: boolean, kind: TourVariant, o: GuideOffice | null, push: (to: string) => void, actingForIt = false): { icon: keyof typeof I; label: string; run: () => void }[] {
  const compose = () => window.dispatchEvent(new Event("politique:compose"));
  if (kind === "office" && o) {
    return [
      { icon: "people", label: fr ? "Inviter mon équipe" : "Invite my team", run: () => push("/parametres#equipe") },
      { icon: "reply", label: fr ? "Répondre aux interpellations" : "Answer the questions", run: () => push(`/elus/${o.officialId}`) },
      o.slug
        ? { icon: "landmark", label: fr ? "Écrire le mot de la mairie" : "Write the town hall's word", run: () => push(`/decouvertes/${o.slug}`) }
        : { icon: "plus", label: fr ? "Publier une annonce" : "Post an announcement", run: compose },
    ];
  }
  if (kind === "team" && o) {
    return [
      actingForIt
        ? { icon: "plus", label: fr ? "Publier une annonce" : "Post an announcement", run: compose }
        : { icon: "landmark", label: fr ? `Agir pour ${o.name}` : `Act for ${o.name}`, run: () => void goTo(o.officialId) },
      { icon: "reply", label: fr ? "Voir les interpellations" : "See the questions", run: () => push(`/elus/${o.officialId}`) },
      { icon: "user", label: fr ? "Mes comptes" : "My accounts", run: () => push("/parametres#fonctions") },
    ];
  }
  return [
    { icon: "plus", label: fr ? "Publier un message" : "Write a post", run: compose },
    { icon: "landmark", label: fr ? "Interpeller un de mes élus" : "Ask one of my officials", run: () => push("/ma-commune#elus") },
    { icon: "alert", label: fr ? "Signaler un problème dans ma commune" : "Report a problem in my commune", run: () => push("/idees?type=signalement&nouveau=1") },
  ];
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/** The first element matching one of the selectors (in their order) that is really on screen. */
function visible(selectors: string): HTMLElement | null {
  for (const sel of selectors.split(",")) {
    for (const el of document.querySelectorAll<HTMLElement>(sel.trim())) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return el;
    }
  }
  return null;
}

async function until<T>(get: () => T | null, ms: number, alive: () => boolean): Promise<T | null> {
  const t0 = performance.now();
  for (;;) {
    const v = get();
    if (v || !alive() || performance.now() - t0 > ms) return v;
    await sleep(50);
  }
}

/** Held in place by the page (the tab bar, a sticky header): scrolling would not move it. */
function pinned(el: HTMLElement): boolean {
  for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
    const p = getComputedStyle(n).position;
    if (p === "fixed" || p === "sticky") return true;
  }
  return false;
}

const calm = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Scrolls the page so the target sits just under the page's own header, and says where it will be
 * once the scroll is over. window.scrollTo only: scrollIntoView moves the whole app on iPhone.
 */
function bring(el: HTMLElement, pad: number, frame: HTMLElement | null): { top: number; bottom: number; fixed: boolean } {
  const r = el.getBoundingClientRect();
  if (pinned(el)) return { top: r.top, bottom: r.bottom, fixed: true };
  const bar = visible(".bar.sticky");
  const inset = (bar && !bar.contains(el) ? bar.offsetHeight : 0) + 10 + pad;
  const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const from = (frame ?? el).getBoundingClientRect().top;
  const y = Math.min(max, Math.max(0, window.scrollY + from - inset));
  const d = y - window.scrollY;
  if (Math.abs(d) > 2) window.scrollTo({ top: y, behavior: calm() ? "auto" : "smooth" });
  return { top: r.top - d, bottom: r.bottom - d, fixed: false };
}

/** Scales a film drawn at a fixed size to the room the card has for it. */
function Fit({ w, h, room, children }: { w: number; h: number; room: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(() => Math.min(1.15, room / h));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setK(Math.max(0.4, Math.min(1.15, el.clientWidth / w, room / h)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h, room]);
  return (
    <div ref={ref} className="flex w-full justify-center overflow-hidden" style={{ height: h * k }}>
      <div className="flex-none" style={{ width: w, height: h, transform: `scale(${k})`, transformOrigin: "top center" }}>{children}</div>
    </div>
  );
}

export default function Tour({ lang: start, name, auto, from = 0, onClose, variant = "citizen", office = null, acting = null }: { lang: "fr" | "en"; name: string; auto: boolean; from?: number; onClose: (why: TourEnd, at: number, of: number) => void; variant?: TourVariant; office?: GuideOffice | null; acting?: string | null }) {
  // Starts in the member's language. The first card's FR / EN switch changes the language of the
  // whole app, not just the tour, so the choice stays everywhere afterwards.
  const [lang, setLang] = useState(start);
  const callFx = useContext(CallFx);
  useEffect(() => setLang(start), [start]);
  const fr = lang === "fr";
  const router = useRouter();
  const app = useMemo(() => isNativeApp(), []);
  // The office accounts have their own tours (office-tour.tsx); without an office, the citizen's.
  const kind: TourVariant = office ? variant : "citizen";
  const steps = useMemo(() => (kind === "office" && office ? officePlan(fr, name, office) : kind === "team" && office ? teamPlan(fr, name, office) : plan(fr, name, app, callFx)), [kind, office, fr, name, app, callFx]);
  const chaps = useMemo(() => (kind === "citizen" ? chapters(fr) : officeChapters(fr, kind)), [kind, fr]);
  const names = useMemo(() => (kind !== "citizen" && office ? { ...places(fr), ...officePlaces(fr, office) } : places(fr)), [kind, office, fr]);

  const [at, setAt] = useState(0);
  /** Where the tour is heading, while it is on its way to another screen. */
  const [trip, setTrip] = useState<string | null>(null);
  const [side, setSide] = useState<Side>("center");
  const [finger, setFinger] = useState<Finger>({ ...FINGER, x: -80, y: -80 });
  const [view, setView] = useState({ w: 390, h: 844 });
  const [away, setAway] = useState(false);

  const hole = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  /** What the frame loop and the async walk share, without waiting for a render. */
  const live = useRef({ target: null as HTMLElement | null, sel: "", pad: 8, side: "center" as Side, trip: false, glide: 0, run: 0, at: 0 });

  const s = steps[at];
  const last = at === steps.length - 1;
  // The welcome and the last card are not counted: "3/19" is about what there is to see.
  const counted = steps.filter((x) => !x.kind);
  const n = counted.indexOf(s) + 1;

  const tapOn = useCallback(async (el: HTMLElement, alive: () => boolean) => {
    const L = live.current;
    const slow = !calm();
    // The light goes to what is about to be tapped, then the finger.
    L.target = el;
    L.sel = "";
    L.pad = 6;
    L.glide = performance.now() + 700;
    const r = el.getBoundingClientRect();
    setFinger((f) => ({ ...f, x: r.left + r.width / 2, y: r.top + r.height / 2, show: true, down: false, ms: slow ? 640 : 0 }));
    await sleep(slow ? 760 : 120);
    if (!alive()) return;
    setFinger((f) => ({ ...f, down: true, n: f.n + 1 }));
    haptic("light");
    await sleep(150);
    if (!alive()) return;
    // A change of screen never starts while a server action is out (lib/nav-settle.ts).
    await new Promise<void>((done) => {
      afterActions(() => {
        if (alive()) el.click();
        done();
      }, 900);
    });
    await sleep(140);
    setFinger((f) => ({ ...f, down: false }));
  }, []);

  /**
   * Goes to another screen the way a member would: the tab, a link on the screen itself (the Jobs
   * card on Procedures), or the picture's menu.
   */
  const travel = useCallback(
    async (path: string, alive: () => boolean) => {
      const direct = visible(`${mark(`tab${path}`)}, ${mark(`nav${path}`)}`) ?? visible(`main a[href="${path}"]`);
      let tapped = false;
      if (direct) {
        await tapOn(direct, alive);
        tapped = true;
      } else {
        const menu = visible(mark("tab-menu"));
        if (menu) {
          await tapOn(menu, alive);
          const row = await until(() => visible(mark(`menu${path}`)), 1800, alive);
          if (row && alive()) {
            // The sheet finishes rising before the finger aims at one of its rows.
            await sleep(460);
            const settled = visible(mark(`menu${path}`));
            if (settled && alive()) {
              await tapOn(settled, alive);
              tapped = true;
            }
          }
          if (!tapped && alive()) {
            // Not in the menu: close it, and wait until it has taken its own step out of the
            // history. It does so with history.back(), which would undo a change of screen
            // started before it: the tour then waited 10 s on the same screen (jobs step).
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            await until(() => ((history.state as { overlay?: number } | null)?.overlay ? null : true), 1500, alive);
            await sleep(160);
          }
        }
      }
      // The tap normally does it. If the screen has not changed after a moment, change it plainly,
      // and ask again now and then: a change of screen can get lost in the router (lib/nav-settle.ts).
      const t0 = performance.now();
      let asked = 0;
      let lastAsk = tapped ? t0 : t0 - 10_000;
      while (alive() && window.location.pathname !== path) {
        const now = performance.now();
        if (now - t0 > 10_000) break;
        if (asked < 3 && now - lastAsk > (tapped && !asked ? 1800 : 2500)) {
          asked++;
          lastAsk = now;
          if ((history.state as { overlay?: number } | null)?.overlay) {
            // A menu left open would cover the next screen: Escape closes it, then we ask.
            document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            await sleep(400);
            if (!alive()) break;
          }
          afterActions(() => alive() && window.location.pathname !== path && router.replace(path, { scroll: false }), 900);
        }
        await sleep(60);
      }
      setFinger((f) => ({ ...f, show: false }));
      // The new screen paints, and the tab bar puts its scroll position back, before we measure.
      if (alive()) await sleep(420);
    },
    [router, tapOn],
  );

  const go = useCallback(
    async (to: number) => {
      const L = live.current;
      const step = steps[to];
      if (!step) return;
      // Where we are heading is kept first: a page reload on the way resumes there.
      saveTourPlace(to, auto, kind, office?.officialId);
      const my = ++L.run;
      const alive = () => my === L.run;
      const moved = Boolean(step.path && window.location.pathname !== step.path);
      if (moved) {
        L.trip = true;
        setTrip(names[step.path!] ?? "");
        await travel(step.path!, alive);
        if (!alive()) return;
      }
      // A screen inside this one, by its #anchor (Paramètres › Équipe): tap its row like a member,
      // or open it plainly. A step without one on the same screen goes back to the list.
      if (step.path && window.location.pathname === step.path && (step.hash ?? "") !== window.location.hash) {
        const row = step.hash ? visible(`main a[href="${step.hash}"]`) : null;
        if (row) await tapOn(row, alive);
        if (!alive()) return;
        if ((step.hash ?? "") !== window.location.hash) {
          window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + (step.hash ?? ""));
          window.dispatchEvent(new HashChangeEvent("hashchange"));
        }
        setFinger((f) => ({ ...f, show: false }));
        await sleep(320);
        if (!alive()) return;
      }
      const el = step.target ? await until(() => visible(step.target!), moved ? 3000 : 350, alive) : null;
      if (!alive()) return;
      L.target = el;
      L.sel = step.target ?? "";
      L.pad = step.pad ?? 8;
      L.glide = performance.now() + 750;
      let where: Side = "center";
      if (el) {
        const r = bring(el, L.pad, step.frame ? visible(step.frame) : null);
        if (window.innerWidth >= 1024) where = "aside";
        // The card takes the half of the screen the target is not in. Something that scrolls was
        // just brought to the top, however tall it is: only where it starts counts.
        else where = (r.fixed ? (r.top + r.bottom) / 2 : r.top + 40) > window.innerHeight * 0.52 ? "top" : "bottom";
      }
      L.side = where;
      L.trip = false;
      L.at = to;
      setSide(where);
      setTrip(null);
      setAt(to);
    },
    [auto, kind, office, names, steps, tapOn, travel],
  );

  const close = useCallback(
    (why: TourEnd) => {
      live.current.run++;
      onClose(why, live.current.at, steps.length);
    },
    [onClose, steps.length],
  );
  // Android's back gesture leaves the tour, like "Plus tard".
  useBack(true, () => {
    close("skip");
    return true;
  });

  const next = useCallback(() => {
    haptic("selection");
    if (live.current.at >= steps.length - 1) return close("done");
    void go(live.current.at + 1);
  }, [close, go, steps.length]);

  const back = useCallback(() => {
    if (live.current.at <= 0) return;
    haptic("selection");
    void go(live.current.at - 1);
  }, [go]);

  // The light: follows its target frame by frame (the page may still be loading or scrolling
  // under it), and never spills under the card.
  useEffect(() => {
    let raf = 0;
    let frame = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const h = hole.current;
      if (!h) return;
      const L = live.current;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let el = L.target;
      if (el && !el.isConnected) el = L.target = null;
      // A target that was late, or that the page drew again: look for it now and then.
      if (!el && L.sel && !L.trip && ++frame % 20 === 0) el = L.target = visible(L.sel);
      h.classList.toggle("is-tracking", performance.now() > L.glide);
      let top = vh / 2;
      let left = vw / 2;
      let width = 0;
      let height = 0;
      if (el) {
        const r = el.getBoundingClientRect();
        let t = r.top - L.pad;
        let b = r.bottom + L.pad;
        const c = L.trip ? null : card.current?.getBoundingClientRect();
        if (c && L.side === "bottom") b = Math.min(b, c.top - 10);
        if (c && L.side === "top") t = Math.max(t, c.bottom + 10);
        t = Math.max(t, 4);
        b = Math.min(b, vh - 4);
        const l = Math.max(4, r.left - L.pad);
        const rt = Math.min(vw - 4, r.right + L.pad);
        if (b - t >= 20 && rt - l >= 20) {
          top = t;
          left = l;
          width = rt - l;
          height = b - t;
        }
      }
      h.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      h.style.width = `${width}px`;
      h.style.height = `${height}px`;
      // Round things (the publish button, a picture) get a round light.
      h.style.borderRadius = `${width && Math.abs(width - height) < 6 && width < 96 ? width / 2 : Math.min(20, height / 2)}px`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Start, and tidy up: the page's own gestures (pull to refresh) rest while the tour is open.
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("guide-open");
    setView({ w: window.innerWidth, h: window.innerHeight });
    void go(Math.min(Math.max(0, from), steps.length - 1));
    const L = live.current;
    return () => {
      L.run++;
      html.classList.remove("guide-open");
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let timer = 0;
    const onResize = () => {
      setView({ w: window.innerWidth, h: window.innerHeight });
      // A turned phone or a resized window: place the same step again.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => !live.current.trip && void go(live.current.at), 250);
    };
    const onKey = (e: KeyboardEvent) => {
      // Only real keys: the tour sends its own Escape to close a menu left open.
      if (!e.isTrusted || live.current.trip) return;
      if (e.key === "ArrowRight" || (e.key === "Enter" && document.activeElement === card.current)) next();
      else if (e.key === "ArrowLeft") back();
      else if (e.key === "Escape") close("skip");
    };
    const onVis = () => setAway(document.hidden);
    window.addEventListener("resize", onResize);
    document.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [back, close, go, next]);

  // Each new card takes the focus, so a keyboard or a screen reader is on it at once.
  useEffect(() => {
    if (!trip) card.current?.focus({ preventScroll: true });
  }, [at, trip]);

  const paused = away || Boolean(trip);
  const chapter = s.chapter >= 0 ? chaps[s.chapter] : null;
  const ChapterIcon = chapter ? I[chapter.icon] : null;
  const demoRoom = Math.max(118, Math.min(196, view.h * 0.23));
  const filmRoom = Math.max(230, Math.min(400, view.h * 0.43));

  const pos: React.CSSProperties =
    side === "aside"
      ? { right: 24, top: "50%", transform: "translateY(-50%)", width: 400 }
      : side === "bottom"
        ? { left: "50%", transform: "translateX(-50%)", bottom: "calc(env(safe-area-inset-bottom) + 12px)" }
        : side === "top"
          ? { left: "50%", transform: "translateX(-50%)", top: "calc(env(safe-area-inset-top) + 12px)" }
          : { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };

  const quiet = "rounded-full px-3 py-2 text-[13px] font-semibold text-muted active:scale-95 hover:bg-paper";
  const never = auto && (
    <button type="button" onClick={() => close("never")} className={quiet}>
      {fr ? "Ne plus afficher" : "Don't show again"}
    </button>
  );

  return (
    <>
      {/* Nothing behind can be touched while the tour is on: it drives the app itself. */}
      <div aria-hidden="true" className="fixed inset-0 z-[90]" style={{ touchAction: "none" }} />
      <div ref={hole} aria-hidden="true" className={`gx-hole ${trip ? "is-trip" : ""}`} />

      {/* On the way: where we are going, and the finger that takes us there. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[94]">
        <FingerDot f={finger} big />
      </div>
      <div role="status" className={`gx-trip ${trip ? "is-on" : ""}`}>
        {trip && (
          <span className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-green text-white"><I.back className="h-3 w-3 rotate-180" /></span>
            {fr ? "En route vers" : "Heading to"} <b>{trip}</b>
          </span>
        )}
      </div>

      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        tabIndex={-1}
        className={`gx-card outline-none ${trip ? "is-away" : ""}`}
        style={{ ...pos, ...(side !== "aside" ? { width: "min(440px, calc(100vw - 24px))" } : null) }}
      >
        <div key={`${s.id}-${side}`} className="gx-card-in relative max-h-[calc(100dvh-24px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain rounded-[28px] border border-line bg-card text-ink shadow-[0_24px_70px_rgba(0,0,0,.45)]">
          {s.kind === "hero" ? (
            <>
              <div className="relative h-[168px] overflow-hidden">
                <Skyline className="absolute inset-0 h-full w-full" fit="xMidYMid slice" top={62} bottom={226} />
                <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(4,11,8,.25) 0%, rgba(4,11,8,0) 40%, rgba(4,11,8,.6) 100%)" }} />
                <div role="group" aria-label={fr ? "Langue de l'application" : "App language"} className="absolute right-3 top-3 flex rounded-full bg-black/35 p-0.5 text-[12px] font-bold text-white backdrop-blur">
                  {(["fr", "en"] as const).map((l) => (
                    <button key={l} type="button" aria-pressed={lang === l} onClick={() => { if (l === lang) return; haptic("selection"); setLang(l); rememberLang(l); void setLanguage(l).catch(() => null).then(() => router.refresh()); }} className={`rounded-full px-2.5 py-1 ${lang === l ? "bg-white text-ink" : ""}`}>
                      {l.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="absolute inset-x-0 bottom-3.5 flex items-end gap-3 px-5">
                  <span className="gx-pop inline-flex"><AppIcon size={52} style={{ boxShadow: "0 10px 30px rgba(0,0,0,.45), 0 0 0 1px rgba(255,255,255,.25)" }} /></span>
                  <p className="gx-in pb-1 text-[12px] font-bold uppercase tracking-[0.16em] text-white" style={{ ["--at" as string]: ".15s" } as React.CSSProperties}>
                    {kind === "office" ? (fr ? "Compte de fonction · 5 minutes" : "Office account · 5 minutes") : kind === "team" ? (fr ? "Guide de l'équipe · 4 minutes" : "Team guide · 4 minutes") : fr ? "Visite guidée · 3 minutes" : "Guided tour · 3 minutes"}
                  </p>
                </div>
              </div>
              <div className="px-5 pb-5 pt-4">
                <h2 id="tour-title" className="font-display text-[25px] font-bold leading-[1.12] tracking-[-0.01em]">{s.title}</h2>
                <p className="mt-2 text-[15px] leading-relaxed text-muted">{s.body}</p>
                <p className="mt-4 text-[11.5px] font-bold uppercase tracking-[0.14em] text-muted">{fr ? "Au programme, ou allez-y directement" : "On the way, or jump straight to"}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {chaps.map((c, k) => {
                    const Icon = I[c.icon];
                    return (
                      <button key={c.name} type="button" onClick={() => { haptic("selection"); void go(steps.findIndex((x) => x.chapter === k)); }} className="flex items-center gap-1.5 rounded-full border border-line bg-paper px-3 py-1.5 text-[13px] font-semibold active:scale-95">
                        <Icon className="h-4 w-4 text-green-deep" />
                        {c.name}
                      </button>
                    );
                  })}
                </div>
                <button type="button" onClick={next} className="gx-go mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-green py-3.5 text-[16px] font-bold text-white active:scale-[0.98]">
                  {fr ? "Commencer la visite" : "Start the tour"}
                  <I.back className="h-4 w-4 rotate-180" />
                </button>
                <div className="mt-1.5 flex items-center justify-between">
                  <button type="button" onClick={() => close("skip")} className={quiet}>{fr ? "Plus tard" : "Later"}</button>
                  {never}
                </div>
              </div>
            </>
          ) : s.kind === "finish" ? (
            <div className="relative overflow-hidden">
              <Confetti />
              <div className="relative flex flex-col items-center px-5 pb-5 pt-6 text-center">
                <Emoji code="1f973" size={88} />
                <h2 id="tour-title" className="mt-2 font-display text-[25px] font-bold leading-tight">{s.title}</h2>
                <p className="mt-1.5 text-[15px] leading-relaxed text-muted">{s.body}</p>
                <div className="mt-4 grid w-full gap-2">
                  {finishActions(fr, kind, office, router.push, acting === office?.officialId).map((x, k) => {
                    const Icon = I[x.icon];
                    return (
                      <button
                        key={x.label}
                        type="button"
                        onClick={() => {
                          haptic("success");
                          close("done");
                          window.setTimeout(x.run, 320);
                        }}
                        className={`flex items-center gap-3 rounded-2xl px-4 py-3 text-left text-[15px] font-bold active:scale-[0.98] ${k === 0 ? "bg-green text-white" : "border border-line bg-paper"}`}
                      >
                        <span className={`flex h-8 w-8 flex-none items-center justify-center rounded-full ${k === 0 ? "bg-white/20" : "bg-green/10 text-green-deep"}`}><Icon className="h-[18px] w-[18px]" /></span>
                        <span className="min-w-0 flex-1">{x.label}</span>
                        <I.back className="h-4 w-4 flex-none rotate-180 opacity-60" />
                      </button>
                    );
                  })}
                </div>
                <p className="mt-3 text-[12.5px] leading-snug text-muted">{kind === "citizen" ? (fr ? "Cette visite reste disponible dans Paramètres › Aide et informations." : "This tour stays available in Settings › Help and information.") : fr ? "Ce guide reste disponible dans Paramètres › Aide et informations." : "This guide stays available in Settings › Help and information."}</p>
                <div className="mt-2 flex w-full items-center justify-between">
                  <button type="button" onClick={back} className={quiet}>{fr ? "Retour" : "Back"}</button>
                  <button type="button" onClick={() => { haptic("success"); close("done"); }} className="rounded-full bg-ink px-5 py-2.5 text-[14px] font-bold text-card active:scale-95">{fr ? "Terminer" : "Finish"}</button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 px-4 pt-3.5">
                {ChapterIcon && <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-green/10 text-green-deep"><ChapterIcon className="h-4 w-4" /></span>}
                <p className="min-w-0 flex-1 truncate text-[12px] font-bold uppercase tracking-[0.12em] text-green-deep">
                  {chapter?.name} <span className="font-semibold normal-case tracking-normal text-muted">· {n}/{counted.length}</span>
                </p>
                <button type="button" onClick={() => close("skip")} className={`${quiet} -mr-1.5`}>{fr ? "Passer" : "Skip"}</button>
              </div>

              {s.demo && (
                <div className="gx-art px-4 pt-3">
                  <Fit w={DEMO_W} h={DEMO_H} room={demoRoom}>{s.demo({ fr, paused })}</Fit>
                </div>
              )}
              {s.film && (
                <div className="gx-stage gx-art relative mx-4 mt-3 overflow-hidden rounded-[22px] py-3">
                  <span className="gx-blob" style={{ left: "-20%", top: "0%", width: 220, height: 220, background: "#0A7A4A" }} />
                  <span className="gx-blob" style={{ right: "-25%", top: "35%", width: 220, height: 220, background: "#F07C00", animationDelay: "-5s" }} />
                  <div className="relative"><Fit w={220} h={450} room={filmRoom}>{s.film({ fr, paused })}</Fit></div>
                </div>
              )}

              <div className="px-4 pb-4 pt-3" aria-live="polite">
                <h2 id="tour-title" className="font-display text-[21px] font-bold leading-tight tracking-[-0.01em]">{s.title}</h2>
                <p className="mt-1.5 text-[15px] leading-relaxed text-muted">{s.body}</p>
                {s.tip && (
                  <p className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-orange-soft px-3 py-1.5 text-[12.5px] font-semibold text-orange">
                    <I.sparkle className="h-3.5 w-3.5 flex-none" />
                    {s.tip}
                  </p>
                )}
                <div className="gx-steps mt-3.5" aria-hidden="true">
                  {counted.map((x, k) => <i key={x.id} className={`${k < n ? "on" : ""} ${k > 0 && counted[k - 1].chapter !== x.chapter ? "gap" : ""}`} />)}
                </div>
                <div className="mt-3 flex items-center gap-1">
                  <button type="button" onClick={back} className={`${quiet} -ml-2`}>{fr ? "Retour" : "Back"}</button>
                  {never}
                  <button type="button" onClick={next} className="gx-go ml-auto flex items-center gap-1.5 rounded-full bg-green px-5 py-2.5 text-[15px] font-bold text-white active:scale-95">
                    {last ? (fr ? "Terminer" : "Finish") : fr ? "Suivant" : "Next"}
                    <I.back className="h-4 w-4 rotate-180" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
