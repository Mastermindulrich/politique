/**
 * Notification copy and preference categories, shared by the in-app toasts,
 * the Web Push sender and the settings page. No server or browser imports here.
 */
import type { Notification } from "@/lib/types";

export type NotifType = Notification["type"];
export type Lang = "fr" | "en";

/**
 * Every category a member can switch on or off. "calls" has no notification row: it decides
 * whether the phones ring (lib/push.ts pushCall). The rest match notif_category() in the database.
 */
export const CATEGORIES = [
  "messages", "calls", "replies", "mentions", "follows", "likes", "reposts",
  "following_posts", "lives", "official_posts",
  "alerts", "pharmacies", "prices", "jobs", "reminders", "civic",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** How the settings screen groups the categories, in this order. */
export const CATEGORY_GROUPS: { id: string; label: Record<Lang, string>; items: Category[] }[] = [
  { id: "conversations", label: { fr: "Messages et appels", en: "Messages and calls" }, items: ["messages", "calls"] },
  { id: "activity", label: { fr: "Vos publications et votre compte", en: "Your posts and account" }, items: ["replies", "mentions", "follows", "likes", "reposts"] },
  { id: "following", label: { fr: "Les comptes que vous suivez", en: "Accounts you follow" }, items: ["following_posts", "lives", "official_posts"] },
  { id: "everyday", label: { fr: "Au quotidien", en: "Everyday life" }, items: ["alerts", "pharmacies", "prices", "jobs", "reminders"] },
  { id: "civic", label: { fr: "Vie citoyenne", en: "Civic life" }, items: ["civic"] },
];

export function categoryOf(t: NotifType): Category | "account" {
  switch (t) {
    case "like": return "likes";
    case "repost": return "reposts";
    case "reply":
    case "quote": return "replies";
    case "mention": return "mentions";
    case "follow":
    case "follow_request":
    case "follow_accepted": return "follows";
    case "following_post": return "following_posts";
    case "live": return "lives";
    case "official_post":
    case "permanence": return "official_posts";
    case "message":
    case "message_reaction": return "messages";
    case "interpellation_answer":
    case "interpellation_new":
    case "proposition_new":
    case "context_note":
    case "report_update":
    case "poll_end": return "civic";
    case "alert": return "alerts";
    case "reminder": return "reminders";
    case "pharmacy": return "pharmacies";
    case "price": return "prices";
    case "opportunity": return "jobs";
    default: return "account";
  }
}

/** Must match notif_default() in the database: every category is on, in the app and on devices. */
export const defaultPref: (c: Category, push: boolean) => boolean = () => true;

/** Who a category listens to. */
export type From = "everyone" | "following";
export const FROM_CATEGORIES = ["replies", "mentions", "likes", "reposts"] as const satisfies readonly Category[];

/**
 * The finer choices (notification_prefs.options), read by the database itself (migration 0029).
 * Every field is optional: a missing one means the default written beside it.
 */
export type NotifOptions = {
  /** Up to 5 communes on top of the voting commune, for alerts, pharmacies and jobs. */
  communes?: number[];
  from?: Partial<Record<(typeof FROM_CATEGORIES)[number], From>>; // "everyone"
  alerts_level?: "all" | "important"; // "all"
  prices_fuel?: boolean; // true
  prices_gas?: boolean; // true
  prices_always?: boolean; // false: only when a price changes
  jobs_kinds?: string[]; // every kind
  jobs_national?: boolean; // true
  quiet_allow?: { calls?: boolean; following_messages?: boolean; urgent?: boolean }; // true, false, true
};
export const MAX_EXTRA_COMMUNES = 5;

export type Prefs = {
  inapp: Partial<Record<Category, boolean>>;
  push: Partial<Record<Category, boolean>>;
  sound: boolean;
  previews: boolean;
  quiet_start: number | null;
  quiet_end: number | null;
  options: NotifOptions;
  paused_until: string | null;
};
export const DEFAULT_PREFS: Prefs = { inapp: {}, push: {}, sound: true, previews: true, quiet_start: null, quiet_end: null, options: {}, paused_until: null };
export const PREFS_COLUMNS = "inapp, push, sound, previews, quiet_start, quiet_end, options, paused_until";

/** A stored row, whatever it lacks, as a full set of preferences. */
export function toPrefs(row: Partial<Prefs> | null | undefined): Prefs {
  const r = row ?? {};
  return {
    ...DEFAULT_PREFS,
    ...r,
    inapp: r.inapp ?? {},
    push: r.push ?? {},
    options: r.options && typeof r.options === "object" && !Array.isArray(r.options) ? r.options : {},
    paused_until: r.paused_until ?? null,
  };
}

export const prefOn = (p: Prefs, c: Category, push: boolean) => {
  const inapp = p.inapp[c] ?? defaultPref(c, false);
  if (!push) return inapp;
  return inapp && (p.push[c] ?? defaultPref(c, true));
};

/** Calls ring the phones unless "calls" is off (older settings: push for messages off). */
export const callsRing = (p: Pick<Prefs, "inapp" | "push">) => (p.inapp.calls ?? true) && (p.push.calls ?? p.push.messages ?? true);

const COPY = {
  fr: {
    like: "a aimé votre publication",
    reply: "a répondu à votre publication",
    repost: "a republié votre publication",
    quote: "a cité votre publication",
    follow: "vous suit désormais",
    mention: "vous a mentionné",
    following_post: "a publié",
    live: "est en direct",
    official_post: "Votre élu a publié",
    interpellation_answer: "a répondu à une interpellation que vous suivez",
    verification: "Votre demande de vérification a été examinée",
    moderation: "Vous avez un avis de la modération",
    message: "vous a écrit",
    poll_end: "Un sondage est terminé",
    alert: "Alerte dans votre commune",
    reminder: "Un de vos papiers arrive à expiration",
    report_update: "Votre signalement a changé de statut",
    pharmacy: "Pharmacies de garde de la semaine",
    price: "Prix officiels du mois",
    opportunity: "Nouvelle offre",
    job_application: "a postulé à votre offre",
    application_update: "Du nouveau pour votre candidature",
    interpellation_new: "vous interpelle publiquement",
    proposition_new: "a déposé une proposition pour votre commune",
    permanence: "programme une permanence en ligne",
    context_note: "Une note de contexte a été ajoutée à une publication que vous avez partagée",
    message_reaction: "a réagi à votre message",
    office_team: "vous invite à rejoindre son équipe",
    follow_request: "demande à vous suivre",
    follow_accepted: "a accepté votre demande",
    newMessage: "Nouveau message",
    someone: "Quelqu'un",
  },
  en: {
    like: "liked your post",
    reply: "replied to your post",
    repost: "reposted your post",
    quote: "quoted your post",
    follow: "followed you",
    mention: "mentioned you",
    following_post: "posted",
    live: "is live",
    official_post: "Your official posted",
    interpellation_answer: "answered a question you follow",
    verification: "Your verification request was reviewed",
    moderation: "A moderation notice concerns you",
    message: "sent you a message",
    poll_end: "A poll has ended",
    alert: "Alert in your commune",
    reminder: "One of your documents is about to expire",
    report_update: "Your report's status changed",
    pharmacy: "This week's on-duty pharmacies",
    price: "Official prices of the month",
    opportunity: "New opening",
    job_application: "applied to your offer",
    application_update: "News about your application",
    interpellation_new: "asked you a public question",
    proposition_new: "sent a proposal for your commune",
    permanence: "scheduled an online surgery",
    context_note: "A context note was added to a post you shared",
    message_reaction: "reacted to your message",
    office_team: "invites you to join its team",
    follow_request: "asked to follow you",
    follow_accepted: "accepted your follow request",
    newMessage: "New message",
    someone: "Someone",
  },
} as const;

export const CATEGORY_LABELS: Record<Lang, Record<Category, { label: string; help: string }>> = {
  fr: {
    messages: { label: "Messages privés", help: "Quand quelqu'un vous écrit ou réagit à vos messages." },
    calls: { label: "Appels", help: "Votre téléphone sonne quand on vous appelle." },
    replies: { label: "Réponses et citations", help: "Quand on répond à vos publications ou qu'on les cite." },
    mentions: { label: "Mentions", help: "Quand quelqu'un écrit votre @nom." },
    follows: { label: "Nouveaux abonnés", help: "Quand quelqu'un s'abonne à vous." },
    likes: { label: "J'aime", help: "Quand on aime vos publications." },
    reposts: { label: "Republications", help: "Quand on republie vos publications." },
    following_posts: { label: "Publications", help: "Quand un compte que vous suivez publie." },
    lives: { label: "Directs", help: "Quand un compte que vous suivez passe en direct." },
    official_posts: { label: "Vos élus", help: "Publications et permanences en ligne des élus de votre commune." },
    alerts: { label: "Alertes de ma commune", help: "Coupures, inondations, routes fermées." },
    pharmacies: { label: "Pharmacies de garde", help: "La liste de la semaine, chaque samedi." },
    prices: { label: "Prix du carburant et du gaz", help: "Les prix officiels fixés chaque mois." },
    jobs: { label: "Emplois et concours", help: "Offres, concours, stages, bourses." },
    reminders: { label: "Rappels de mes papiers", help: "Avant l'expiration de vos documents." },
    civic: { label: "Interpellations et idées", help: "Réponses des élus, suivi de vos signalements, notes de contexte." },
  },
  en: {
    messages: { label: "Direct messages", help: "When someone writes to you or reacts to your messages." },
    calls: { label: "Calls", help: "Your phone rings when someone calls you." },
    replies: { label: "Replies and quotes", help: "When someone replies to or quotes your posts." },
    mentions: { label: "Mentions", help: "When someone writes your @handle." },
    follows: { label: "New followers", help: "When someone follows you." },
    likes: { label: "Likes", help: "When someone likes your posts." },
    reposts: { label: "Reposts", help: "When someone reposts your posts." },
    following_posts: { label: "Posts", help: "When an account you follow posts." },
    lives: { label: "Lives", help: "When an account you follow goes live." },
    official_posts: { label: "Your officials", help: "Posts and online surgeries of your commune's officials." },
    alerts: { label: "Alerts in my commune", help: "Power cuts, floods, closed roads." },
    pharmacies: { label: "On-duty pharmacies", help: "This week's list, every Saturday." },
    prices: { label: "Fuel and gas prices", help: "The official prices set each month." },
    jobs: { label: "Jobs and exams", help: "Jobs, exams, internships, scholarships." },
    reminders: { label: "Document reminders", help: "Before your documents expire." },
    civic: { label: "Public questions and ideas", help: "Officials' answers, updates on your reports, context notes." },
  },
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

export type NotifContext = {
  type: NotifType;
  actorName: string | null;
  postText?: string | null;
  messageText?: string | null;
  /** What a service notification is about: the alert, the document, the pharmacies, the prices... */
  detail?: string | null;
  /** A title of its own for some service notifications ("Fuel prices change"). */
  detailTitle?: string | null;
  lang: Lang;
  previews?: boolean;
};

/** Title and body for a toast or a push notification. */
export function describe(n: NotifContext): { title: string; body: string } {
  const c = COPY[n.lang];
  const who = n.actorName || c.someone;
  const quote = n.postText ? clip(n.postText.replace(/\s+/g, " ").trim(), 140) : "";
  switch (n.type) {
    case "message":
      return { title: who, body: n.previews !== false && n.messageText ? clip(n.messageText, 180) : c.message };
    case "following_post":
      return { title: `${who} ${c.following_post}`, body: quote };
    case "live":
      return { title: `${who} ${c.live}`, body: quote || (n.lang === "fr" ? "Touchez pour regarder." : "Tap to watch.") };
    case "official_post":
      return { title: `${c.official_post} · ${who}`, body: quote };
    case "verification":
    case "moderation":
    case "poll_end":
      return { title: "POLITIQUE", body: c[n.type] };
    case "alert":
    case "reminder":
    case "report_update":
    case "pharmacy":
    case "price":
    case "opportunity":
      return { title: n.detailTitle || c[n.type], body: n.detail ? clip(n.detail, 180) : "" };
    case "context_note":
      return { title: n.lang === "fr" ? "Note de contexte" : "Context note", body: quote ? (n.lang === "fr" ? `${c.context_note} : « ${quote} »` : `${c.context_note}: “${quote}”`) : c.context_note };
    case "message_reaction":
      return { title: who, body: n.detail ? clip(`${c.message_reaction} ${n.detail}`, 180) : c.message_reaction };
    case "application_update":
      return { title: c[n.type], body: n.detail ? clip(n.detail, 180) : "" };
    case "office_team":
      return { title: who, body: c.office_team };
    case "job_application":
    case "interpellation_new":
    case "proposition_new":
    case "permanence":
      return { title: `${who} ${c[n.type]}`, body: n.detail ? clip(n.detail, 180) : quote };
    default:
      if (!quote) return { title: who, body: c[n.type] };
      return { title: who, body: n.lang === "fr" ? `${c[n.type]} : « ${quote} »` : `${c[n.type]}: “${quote}”` };
  }
}

/** Where tapping the notification leads. `refHref` is a more precise place found by lib/notify-detail.ts. */
export function hrefFor(n: { type: NotifType; post_id: string | null; ref_id: string | null; actorHandle?: string | null; refHref?: string | null }) {
  if (n.refHref) return n.refHref;
  if (n.type === "message" && n.ref_id) return `/messages/${n.ref_id}`;
  if (n.type === "message_reaction") return "/messages";
  if (n.type === "pharmacy") return "/ma-commune/pharmacies";
  if (n.type === "price") return "/ma-commune/prix";
  if ((n.type === "opportunity" || n.type === "job_application" || n.type === "application_update") && n.ref_id) return `/demarches/emplois/${n.ref_id}`;
  if (n.type === "opportunity") return "/demarches/emplois";
  if (n.type === "interpellation_new" && n.ref_id) return `/interpellations/${n.ref_id}`;
  if (n.type === "proposition_new") return "/idees";
  if (n.type === "follow_request") return "/abonnes/demandes";
  if ((n.type === "follow" || n.type === "follow_accepted") && n.actorHandle) return `/u/${n.actorHandle}`;
  if (n.type === "interpellation_answer" && n.ref_id) return `/interpellations/${n.ref_id}`;
  if (n.type === "verification") return "/parametres#verification";
  if (n.type === "office_team") return "/parametres#fonctions";
  if (n.type === "alert") return "/ma-commune/alertes";
  if (n.type === "reminder") return "/demarches/rappels";
  if (n.type === "report_update") return "/idees?type=signalement";
  // The room sends on to the post once the live is over.
  if (n.type === "live" && n.post_id) return `/direct/${n.post_id}`;
  if (n.post_id) return `/p/${n.post_id}`;
  return "/notifications";
}
