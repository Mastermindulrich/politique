export type AccountType = "citoyen" | "elu" | "institution" | "media";
export type Mandate =
  | "president" | "vice_president" | "premier_ministre" | "ministre"
  | "president_institution" | "depute" | "senateur" | "maire"
  | "president_conseil_regional" | "gouverneur_district"
  | "prefet" | "sous_prefet"
  | "conseiller_municipal" | "conseiller_regional" | "autre";

export type Institution = "presidence" | "gouvernement" | "assemblee" | "senat" | "district" | "region" | "commune" | "prefectoral";

export type Profile = {
  id: string;
  handle: string;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  banner_url: string | null;
  website: string | null;
  account_type: AccountType;
  verified: boolean;
  verified_at: string | null;
  lang: "fr" | "en";
  theme: "system" | "light" | "dark";
  low_data: boolean;
  /** Off: nothing is recorded when this member reads, and they see no one else's ticks either. */
  read_receipts?: boolean;
  shown_commune_id: number | null;
  followers_count: number;
  following_count: number;
  posts_count: number;
  is_owner?: boolean;
  is_admin: boolean;
  is_moderator: boolean;
  suspended_until: string | null;
  onboarded_at: string | null;
  /** Joined without a real name: the app asks for it (0012). */
  needs_name?: boolean;
  /** Posts for followers only, and followers accepted one by one (0036). Missing before that migration runs. */
  protected?: boolean;
  created_at: string;
  /** Set while a member works for this office account (lib/office-acting.ts). */
  acting?: import("./office-acting").Acting;
};

export type PrivateProfile = {
  user_id: string;
  vote_region_id: number | null;
  vote_department_id: number | null;
  vote_commune_id: number | null;
  vote_locality: string | null;
  is_registered_voter: boolean | null;
  phone: string | null;
  birth_year: number | null;
  /** 0036, all missing before that migration runs. The birth date is only ever the member's own to read. */
  birth_date?: string | null;
  needs_birth_date?: boolean;
  minor_declared?: boolean;
  underage?: boolean;
  dm_policy?: DmPolicy;
};

/** Who may start a conversation with this member (0036). */
export type DmPolicy = "everyone" | "following" | "nobody";

export type Media = {
  type: "image" | "video";
  url: string;
  alt?: string;
  width?: number;
  height?: number;
  duration?: number;
  poster?: string;
  /** ThumbHash of a photo (base64, about 25 bytes): its blurred preview while it loads. */
  thumbhash?: string;
};

/** The card shown under a post that contains a link. Fetched and written by the server. */
export type LinkPreview = { url: string; title: string; description?: string; image?: string; site: string };

export type Poll = {
  post_id: string;
  options: string[];
  ends_at: string;
  votes_count: number;
  counts: number[];
};

export type Post = {
  id: string;
  author_id: string;
  kind: "post" | "reply" | "quote";
  text: string;
  lang: string;
  parent_id: string | null;
  root_id: string | null;
  quoted_id: string | null;
  visibility: "public" | "followers";
  media: Media[];
  link?: LinkPreview | null;
  commune_id: number | null;
  hashtags: string[];
  mentions: string[];
  reply_count: number;
  like_count: number;
  repost_count: number;
  quote_count: number;
  bookmark_count: number;
  view_count: number;
  is_pinned: boolean;
  is_hidden: boolean;
  /** Who may reply (0022). Missing before that migration runs. */
  reply_policy?: "everyone" | "following" | "mentioned" | "nobody";
  /** A reply the conversation's author tucked away under "Réponses masquées" (0022). */
  hidden_by_author?: boolean;
  /** The live this post announces (0028). Missing before that migration runs. */
  live_id?: string | null;
  /** Photos or video behind a warning (0036). Missing before that migration runs. */
  sensitive?: boolean;
  /** Reported as adult content, not looked at yet: kept from members under 18. */
  age_held?: boolean;
  /** A moderator put the mark on: the author cannot take it off. */
  sensitive_by_staff?: boolean;
  /** Set by the server for signed-out visitors: there are photos, and they need an account to see them. */
  media_withheld?: boolean;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
};

/** A live video (0028), as members see it: never where the picture is on Cloudflare. */
export type LiveInfo = {
  id: string;
  post_id: string | null;
  author_id: string;
  status: "live" | "ended";
  started_at: string;
  ended_at: string | null;
  viewers_now: number;
  viewers_peak: number;
};

export type PostLabel = {
  id: string;
  post_id: string;
  label: "contexte" | "contestee" | "fausse" | "satire" | "officiel";
  note: string | null;
  source_url: string | null;
  labeled_by: string;
};

/** A post as rendered: joined with author, poll, quoted post and the viewer's state. */
export type FeedPost = Post & {
  author: Pick<Profile, "id" | "handle" | "display_name" | "avatar_url" | "verified" | "account_type" | "is_owner">;
  poll: Poll | null;
  /** Set when the post announces a live (on air or ended). */
  live?: LiveInfo | null;
  quoted: (Post & { author: FeedPost["author"] }) | null;
  labels: PostLabel[];
  liked: boolean;
  reposted: boolean;
  bookmarked: boolean;
  voted: number | null;
  reposted_by?: Pick<Profile, "handle" | "display_name"> | null;
  reason?: string | null;
  /** Where the next page of this feed starts (the ranking moment for "Pour vous"). */
  created_at_sort?: string;
  /** Links, #hashtags and @mentions found by twitter-text on the server; see lib/text-entities.ts. */
  entities?: TextEntity[];
  /** Whether the viewer may reply, filled in only when the post limits replies. */
  can_reply?: boolean;
  /** The Note de contexte shown under the post, when readers rated one helpful (0023). */
  context_note?: ContextNote | null;
};

export type NoteKind = "trompeur" | "manque_contexte" | "pas_trompeur";
/** A Note de contexte as shown under a post. Never says who wrote it. */
export type ContextNote = { id: string; classification: NoteKind; text: string; source_url: string };

export type TextEntity = { kind: "url" | "hashtag" | "mention"; start: number; end: number; value: string };

export type Official = {
  id: string;
  profile_id: string | null;
  full_name: string;
  mandate: Mandate;
  title: string | null;
  party: string | null;
  region_id: number | null;
  department_id: number | null;
  commune_id: number | null;
  circonscription: string | null;
  term_start: string | null;
  term_end: string | null;
  photo_url: string | null;
  bio: string | null;
  claimed_at: string | null;
  office_key?: string | null;
  institution?: Institution | null;
  role?: string | null;
  rank?: number;
  gender?: "F" | "M" | null;
  vacant?: boolean;
  note?: string | null;
  source_url?: string | null;
  source_label?: string | null;
  source_checked?: string | null;
  personal_profile_id?: string | null;
  profile?: Pick<Profile, "id" | "handle" | "display_name" | "avatar_url" | "verified" | "is_owner"> | null;
  personal?: Pick<Profile, "id" | "handle" | "display_name" | "avatar_url" | "verified" | "is_owner"> | null;
};

export type Interpellation = {
  id: string;
  author_id: string;
  official_id: string;
  post_id: string | null;
  title: string;
  body: string | null;
  upvotes_count: number;
  status: "ouverte" | "repondue" | "classee";
  answer_post_id: string | null;
  answered_at: string | null;
  created_at: string;
  author?: FeedPost["author"];
  official?: Official;
  voted?: boolean;
};

export type Promise_ = {
  id: string;
  official_id: string;
  title: string;
  description: string | null;
  source_url: string | null;
  made_at: string | null;
  due_at: string | null;
  status: "annoncee" | "en_cours" | "tenue" | "partiellement_tenue" | "non_tenue";
  status_note: string | null;
  created_by: string;
  verified_by: string | null;
  created_at: string;
  updated_at: string;
};

export type Permanence = {
  id: string;
  official_id: string;
  host_id: string;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string;
  status: "planifiee" | "en_cours" | "terminee" | "annulee";
  post_id: string | null;
};

export type Notification = {
  id: string;
  user_id: string;
  actor_id: string | null;
  type:
    | "like" | "reply" | "repost" | "quote" | "follow" | "mention" | "poll_end"
    | "interpellation_answer" | "official_post" | "verification" | "moderation" | "message" | "following_post"
    | "alert" | "reminder" | "report_update" | "live"
    | "pharmacy" | "price" | "opportunity" | "job_application" | "application_update" | "interpellation_new" | "proposition_new" | "permanence" | "context_note" | "message_reaction" | "office_team" | "follow_request" | "follow_accepted";
  post_id: string | null;
  ref_id: string | null;
  read_at: string | null;
  created_at: string;
  actor?: FeedPost["author"] | null;
  post?: Pick<Post, "id" | "text"> | null;
};

export type Conversation = {
  id: string;
  is_group: boolean;
  title: string | null;
  last_message_at: string | null;
  created_by?: string | null;
  created_at?: string;
  /** Group info and settings (migration 0032). */
  description?: string | null;
  photo_path?: string | null;
  info_admins_only?: boolean;
  send_admins_only?: boolean;
  add_admins_only?: boolean;
  members: {
    user_id: string;
    last_read_at: string | null;
    read_receipt_at?: string | null;
    delivered_at?: string | null;
    role?: "admin" | "member";
    joined_at?: string;
    profile: FeedPost["author"];
  }[];
  last_message?: Pick<Message, "text" | "sender_id" | "created_at" | "media" | "kind" | "meta"> | null;
  /** The viewer's own view of this conversation: kept per member, not shared. */
  pinned_at?: string | null;
  archived_at?: string | null;
  marked_unread?: boolean;
  muted?: boolean;
  /** When a timed mute ends (null: for good). */
  muted_until?: string | null;
  /** A short-lived link to the group's photo. */
  photo_url?: string | null;
  /** When the viewer left this group or was removed from it: they read it up to then (0033). */
  left_at?: string | null;
};

/** One photo or file sent in a direct message (private bucket "politique-dm"). */
export type DmAttachment = {
  type: "image" | "file";
  /** <conversation_id>/<sender_id>/<file> inside the private bucket. */
  path: string;
  name?: string;
  size?: number;
  mime?: string;
  width?: number;
  height?: number;
  /** Voice note recorded in the app (type "file", audio mime). */
  voice?: boolean;
  /** A photo with a light display copy next to it (path + ".d.webp"), shown in the bubble. */
  preview?: boolean;
  /** Seconds, for voice notes. */
  duration?: number;
  /** 0-100 loudness samples drawn as the voice note's waveform. */
  peaks?: number[];
};

/** A sticker shipped with the site: "noto/1f602" (animated emoji) or "politique/akwaba". */
export type DmSticker = { type: "sticker"; id: string };
/** A GIF from GIPHY, shown from GIPHY's servers. */
export type DmGif = { type: "gif"; id: string; url: string; width?: number; height?: number; title?: string };
/** Anything a message can carry: photos and files, or one sticker, or one GIF. */
export type DmMedia = DmAttachment | DmSticker | DmGif;

/** One member's reaction to a message (one per member and message). */
export type MessageReaction = { message_id: string; user_id: string; emoji: string };

export type Message = {
  id: string;
  conversation_id: string;
  sender_id: string;
  text: string;
  media: DmMedia[];
  created_at: string;
  deleted_at: string | null;
  /** The message this one answers, quoted above it. Null once that message is deleted. */
  reply_to?: string | null;
  /** When the sender last changed its text (migration 0026); shown as "modifié". */
  edited_at?: string | null;
  /** 'system': a line saying what happened in a group, written by the database (migration 0032). */
  kind?: "text" | "system";
  meta?: { e: string; u?: string[]; n?: string[]; v?: string | null } | null;
  /** The members this message @mentions: told even when they muted the group. */
  mentions?: string[] | null;
};

export type Report = {
  id: string;
  reporter_id: string;
  post_id: string | null;
  profile_id: string | null;
  message_id: string | null;
  reason: string;
  details: string | null;
  status: "open" | "reviewing" | "actioned" | "dismissed";
  created_at: string;
  reporter?: FeedPost["author"];
  post?: (Pick<Post, "id" | "text" | "author_id" | "is_hidden"> & { author: FeedPost["author"] }) | null;
  profile?: FeedPost["author"] | null;
};

export type VerificationRequest = {
  id: string;
  user_id: string;
  requested_type: AccountType;
  full_name: string;
  official_id: string | null;
  organisation: string | null;
  document_path: string | null;
  proof_path: string | null;
  status: "pending" | "approved" | "rejected";
  notes: string | null;
  created_at: string;
  user?: FeedPost["author"];
};

export type Proposition = {
  id: string;
  author_id: string;
  commune_id: number;
  title: string;
  body: string;
  votes_count: number;
  status: "nouvelle" | "etudiee" | "adoptee" | "refusee";
  response_post_id: string | null;
  /** 0015: a problem to fix ("signalement") or an idea. */
  kind?: "idee" | "signalement";
  category?: string | null;
  place?: string | null;
  photo_url?: string | null;
  status_changed_at?: string | null;
  created_at: string;
  author?: FeedPost["author"];
  voted?: boolean;
};

export type Barometer = {
  id: string;
  month: string;
  question: string;
  options: string[];
  opens_at: string;
  closes_at: string;
};
