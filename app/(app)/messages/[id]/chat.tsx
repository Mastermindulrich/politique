"use client";
/* eslint-disable @next/next/no-img-element */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ReportDialog } from "@/app/components/post/report-dialog";
import { NameBadge } from "@/app/components/ui/badge";
import { I } from "@/app/components/ui/icons";
import { ActionSheet, Sheet, useConfirm } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { useReaderZone } from "@/app/components/ui/rel-time";
import { markConversationRead, toggleBlock } from "@/lib/actions";
import { DM_MAX_FILES, DM_URL_TTL, attachmentsOf, gifOf, isJumboEmoji, isVideo, pathsToSign, stickerOf } from "@/lib/dm-media";
import { prepare, removeUploaded, signPaths, tooBig, upload } from "@/lib/dm-upload";
import { newSendKey } from "@/lib/send-key";
import { type KeptSound, UPLOADED, isKept, leavesAlone, letGo, openChats, sendKept, waiting } from "@/lib/dm-outbox";
import { copyPath } from "@/lib/display-copy";
import { dateText } from "@/lib/dates";
import { t as dict } from "@/lib/i18n";
import { errorText } from "@/lib/i18n-social";
import { supabaseBrowser } from "@/lib/supabase/client";
import { realtimeAuthReady } from "@/lib/supabase/realtime-auth";
import { type VoiceNote, useVoiceRecorder, voiceSupported } from "@/lib/voice-recorder";
import { VoicePanel } from "./voice-panel";
import type { DmAttachment, DmGif, DmMedia, FeedPost, Message, MessageReaction } from "@/lib/types";
import { MessageAttachments } from "./attachments";
import { PhotoViewer } from "@/app/components/ui/photo-viewer";
import { prepareSave, savePhoto } from "@/lib/save-photo";
import { nativeMediaAvailable, pickNative, unreadable } from "@/lib/native-media";
import { TypingBubble } from "./typing";
import { ComposerPanel, type PanelTab } from "./composer-panel";
import { ReactionChips, ReactionDetails, ReactionMenu } from "./reactions";
import { StickerView } from "./sticker";
import { haptic } from "@/lib/haptics";
import { clearDraft, getDraft, setDraft } from "@/lib/dm-drafts";
import { useDraftSaver } from "@/lib/use-draft-saver";
import { Quote } from "./quote";
import { ForwardSheet } from "./forward-sheet";
import { revealMessage } from "./chat-search";
import { useSafeTransition } from "@/lib/safe-transition";
import { eventActor, eventText, groupWords, mentionedIds } from "@/lib/i18n-groups";
import { MentionText } from "./mention-text";
import { ChatLinkCard } from "./link-card";
import { Avatar } from "@/app/components/ui/avatar";
import { MessageInfo } from "./message-info";
import dynamic from "next/dynamic";

// Opened only once photos are picked: the markup code is not part of the chat's first download.
const PhotoReview = dynamic(() => import("@/app/components/media/photo-review").then((m) => m.PhotoReview), { ssr: false });
/** Photos that open the review screen (a GIF or an SVG goes as it is: drawing on it would flatten it). */
const reviewable = (f: File) => /^image\//.test(f.type) && !/gif|svg/i.test(f.type);

type Props = {
  conversationId: string;
  viewerId: string;
  lang: "fr" | "en";
  initial: Message[];
  initialUrls: Record<string, string>;
  initialReactions: MessageReaction[];
  gifs: boolean;
  members: FeedPost["author"][];
  /** How far the viewer had read when this screen was built, before it was marked read. */
  lastReadAt: string | null;
  /** How far each other member has read, as far as they allow it to be shown. */
  initialReads: Record<string, string | null>;
  /** The viewer sends read receipts, and therefore sees when the others have read. */
  receipts: boolean;
  /** How far each other member's phone or browser has received the conversation (migration 0026). */
  initialDelivered: Record<string, string | null>;
  /** A group conversation, whatever its size today (a group of two is still a group). */
  isGroup?: boolean;
  /** False when the viewer may not write here (admins-only group, deleted account). */
  canSend?: boolean;
  /** What stands in for the message box when the viewer may not write. */
  closedNote?: string | null;
};

/** An attachment waiting in the tray above the message box. */
type Draft = { key: string; preview: string; name: string; kind: DmAttachment["type"]; status: "uploading" | "done" | "error"; att?: DmAttachment; file: File };

/** How long a "typing" signal stays on screen without a new one. */
const TYPING_TTL = 4500;
const TYPING_EVERY = 2500;
type Typing = { kind: "text" | "voice"; until: number };

/** What a message carries, as one string: its files, sticker or GIF. */
const mediaKey = (media: unknown) => (Array.isArray(media) ? (media as DmMedia[]).map((x) => ("path" in x ? x.path : "url" in x ? x.url : x.id)).join("|") : "");
const samePaths = (a: unknown, b: unknown) => mediaKey(a) === mediaKey(b);
/** How long a finger stays on a message before its reactions open. */
const LONG_PRESS = 420;
/** How far a message is dragged to the right before letting go answers it, as on WhatsApp. */
const REPLY_PULL = 56;

/** How long after sending a message can still be edited, as on WhatsApp (edit_message, migration 0026). */
const EDIT_WINDOW = 15 * 60_000;

/** `at` is a mark (delivered, read) that has reached the moment `iso`. */
const reached = (at: string | null | undefined, iso: string) => Boolean(at && Date.parse(at) >= Date.parse(iso));

/** A name for a message on screen before the server has given it one; never twice the same. */
const nextTmpId = () => `tmp-${newSendKey()}`;

/** A "sending…" copy that this stored row replaces. */
const isEcho = (tmp: Message, row: Message) => tmp.id.startsWith("tmp-") && tmp.sender_id === row.sender_id && tmp.text === row.text && samePaths(tmp.media, row.media);

/**
 * Put the stored rows together with what is on screen: one copy of each message, oldest first.
 * Messages still being sent stay until their stored row arrives.
 */
function mergeMessages(current: Message[], rows: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const m of current) byId.set(m.id, m);
  // Only a row that is new here can be the stored copy of a message being sent: an older "ok" already
  // on screen must not swallow the "ok" just written.
  const fresh = rows.filter((r) => !byId.has(r.id));
  for (const r of rows) byId.set(r.id, r);
  const all = Array.from(byId.values()).filter((m) => !m.id.startsWith("tmp-") || !fresh.some((r) => isEcho(m, r)));
  return all.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

/**
 * The conversation as stored now: rows replace what is on screen (an edited text comes in), and a
 * message on screen inside the span the rows cover that is not among them has been deleted for
 * everyone, or for this member on another device. `gone` are messages known to be deleted.
 */
function syncMessages(current: Message[], rows: Message[], gone: Set<string>): Message[] {
  const ids = new Set(rows.map((r) => r.id));
  const from = rows.length ? Date.parse(rows[0].created_at) : Infinity;
  const to = rows.length ? Date.parse(rows[rows.length - 1].created_at) : -Infinity;
  const kept = current.filter((m) => {
    if (gone.has(m.id)) return false;
    if (m.id.startsWith("tmp-") || ids.has(m.id)) return true;
    const at = Date.parse(m.created_at);
    return at < from || at > to;
  });
  return mergeMessages(kept, rows);
}

/** One member's reaction to one message set to an emoji, or removed (null). */
function applyReaction(list: MessageReaction[], messageId: string, userId: string, emoji: string | null): MessageReaction[] {
  const rest = list.filter((r) => !(r.message_id === messageId && r.user_id === userId));
  return emoji ? [...rest, { message_id: messageId, user_id: userId, emoji }] : rest;
}

/**
 * Like WhatsApp: one tick, the message is stored; two, it has reached every other member's phone or
 * browser (delivered_at, migration 0026); two in green, every other member has read it. Green only
 * between members who both send read receipts (Paramètres → Messages).
 */
type TickState = "sent" | "delivered" | "read";
function Ticks({ state, label }: { state: TickState; label: string }) {
  return (
    <span role="img" aria-label={label} title={label} className={`ml-1 inline-flex translate-y-[2px] ${state === "read" ? "text-green-deep" : "text-muted"}`}>
      {state !== "sent" ? (
        <svg aria-hidden="true" viewBox="0 0 18 14" className="h-[13px] w-[17px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round">
          <path d="m1 8 3.2 3.4L10 3.4" /><path d="m6.6 8 3.2 3.4L16.6 3.4" />
        </svg>
      ) : (
        <svg aria-hidden="true" viewBox="0 0 13 14" className="h-[13px] w-[12px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round">
          <path d="m2 8 3.2 3.4L11 3.4" />
        </svg>
      )}
    </span>
  );
}

function KeyboardIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8" />
    </svg>
  );
}

type ListProps = {
  messages: Message[];
  viewerId: string;
  lang: "fr" | "en";
  timeZone: "UTC" | undefined;
  isGroup: boolean;
  byId: Map<string, FeedPost["author"]>;
  handles: Set<string>;
  reactions: MessageReaction[];
  unsent: Record<string, Message>;
  firstUnread: string | null;
  touch: boolean;
  urls: Record<string, string>;
  tickOf: (iso: string) => TickState;
  onMenu: (id: string) => void;
  onDetails: (id: string) => void;
  onView: (v: { items: DmAttachment[]; at: DmAttachment }) => void;
  onLoaded: () => void;
  onRetry: (m: Message) => void;
  onDrop: (m: Message) => void;
};

/**
 * The messages. Apart from the message box and remembered (memo): a letter typed, "is typing…" or an
 * open sheet changes nothing here, and drawing 100 messages again at each key made the letters late
 * on ordinary phones. Everything handed to it must keep the same identity until it really changes.
 */
const MessageList = memo(function MessageList({ messages, viewerId, lang, timeZone, isGroup, byId, handles, reactions, unsent, firstUnread, touch, urls, tickOf, onMenu, onDetails, onView, onLoaded, onRetry, onDrop }: ListProps) {
  const t = dict(lang);
  const fmtDay = (iso: string) => dateText(iso, lang, { day: "numeric", month: "long", timeZone });
  const fmtTime = (iso: string) => dateText(iso, lang, { hour: "2-digit", minute: "2-digit", timeZone });
  // Messages from the same person within 5 minutes form one group: tight spacing,
  // joined corners, one timestamp under the last one, like iMessage and X.
  const sameGroup = (a?: Message, b?: Message) =>
    Boolean(a && b && a.kind !== "system" && b.kind !== "system" && a.sender_id === b.sender_id && fmtDay(a.created_at) === fmtDay(b.created_at) && Math.abs(Date.parse(b.created_at) - Date.parse(a.created_at)) < 5 * 60_000);
  return (
    <ul className="flex min-w-0 flex-col">
      {messages.map((m, i) => {
        const mine = m.sender_id === viewerId;
        const prev = messages[i - 1], next = messages[i + 1];
        const showDay = !prev || fmtDay(prev.created_at) !== fmtDay(m.created_at);
        const first = !sameGroup(prev, m);
        const last = !sameGroup(m, next);
        const atts = attachmentsOf(m.media);
        const sticker = stickerOf(m.media);
        const gif = gifOf(m.media);
        const jumbo = !atts.length && isJumboEmoji(m.text);
        const rx = reactions.filter((r) => r.message_id === m.id);
        const failed = m.id in unsent;
        const pending = m.id.startsWith("tmp-") && !failed;
        // Corner on the sender's side: round at the top of a group, flat in the middle, tail at the end.
        const corner = mine
          ? `${first ? "" : "rounded-tr-lg"} ${last ? "rounded-br-md" : "rounded-br-lg"}`
          : `${first ? "" : "rounded-tl-lg"} ${last ? "rounded-bl-md" : "rounded-bl-lg"}`;
        if (m.kind === "system") {
          // What happened in the group, centred between the messages, as on WhatsApp.
          return (
            <li key={m.id} className="flex flex-col">
              {showDay && <span className="my-4 self-center rounded-full bg-paper px-3 py-1 text-[12px] font-semibold text-muted">{fmtDay(m.created_at)}</span>}
              <span className="my-2 max-w-[86%] self-center rounded-2xl bg-paper/90 px-3 py-1.5 text-center text-[12.5px] font-medium leading-snug text-muted">
                {eventText(m.meta, eventActor(m.meta, m.sender_id, viewerId, (id) => byId.get(id)?.display_name, lang), lang, viewerId, m.sender_id)}
              </span>
            </li>
          );
        }
        return (
          <li key={m.id} className={`flex flex-col ${showDay ? "" : first ? "mt-3" : "mt-0.5"}`}>
            {showDay && (
              <span className="my-4 self-center rounded-full bg-paper px-3 py-1 text-[12px] font-semibold text-muted">{fmtDay(m.created_at)}</span>
            )}
            {m.id === firstUnread && (
              <span className="my-3 self-center rounded-full bg-green-soft px-3 py-1 text-[12px] font-bold text-green-deep">{t.messages.unreadHere}</span>
            )}
            <div className={`group/msg relative flex min-w-0 max-w-[78%] flex-col gap-0.5 ${mine ? "items-end self-end" : "items-start self-start"} ${pending ? "opacity-60" : ""} ${rx.length && !last ? "mb-1.5" : ""}`}>
              {isGroup && !mine && first && byId.get(m.sender_id) && <span className="mb-0.5 ml-3 inline-flex items-center gap-1 text-[12px] font-medium text-muted">{byId.get(m.sender_id)!.display_name}<NameBadge p={byId.get(m.sender_id)!} size={12} lang={lang} /></span>}
              <div
                data-mid={m.id}
                className={`relative flex min-w-0 max-w-full flex-col gap-0.5 ${mine ? "items-end" : "items-start"} ${touch ? "no-callout" : ""}`}
                // Up and down still belongs to the list; sideways and the long press are handled
                // by the gestures above.
                style={{ touchAction: "pan-y" }}
                onContextMenu={(e) => { if (touch) e.preventDefault(); else if (!pending) { e.preventDefault(); onMenu(m.id); } }}
              >
                {m.reply_to && (
                  <Quote
                    message={messages.find((x) => x.id === m.reply_to) ?? null}
                    people={byId}
                    viewerId={viewerId}
                    lang={lang}
                    tone={mine ? "mine" : "theirs"}
                    onTap={() => { if (m.reply_to) revealMessage(m.reply_to); }}
                  />
                )}
                {sticker && <StickerView id={sticker.id} size={136} />}
                {gif && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={gif.url} alt={gif.title || t.messages.gif} loading="lazy" draggable={false} onLoad={onLoaded} className={`max-w-full rounded-[20px] bg-paper object-cover ${corner}`} style={{ width: Math.min(240, gif.width ?? 200), aspectRatio: gif.width && gif.height ? `${gif.width} / ${gif.height}` : undefined }} />
                )}
                {atts.length > 0 && <MessageAttachments items={atts} urls={urls} mine={mine} lang={lang} onOpen={(a) => onView({ items: atts, at: a })} onLoaded={onLoaded} />}
                {/* On a phone the text is not selectable: holding a message opens its reactions, and
                    the phone's own Copy / Look up menu used to open over them. Copy is in the menu. */}
                {m.text && (jumbo ? (
                  <p className={`${touch ? "" : "selectable "}max-w-full px-1 text-[46px] leading-[1.15] [overflow-wrap:anywhere]`}>{m.text.trim()}</p>
                ) : (
                  <p className={`${touch ? "" : "selectable "}max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[22px] px-4 py-2 text-[15.5px] leading-[1.35] ${corner} ${mine ? "bg-green text-white shadow-[0_1px_1px_rgba(0,0,0,0.06)]" : "bg-paper text-ink"}`}><MentionText text={m.text} handles={handles} mine={mine} /></p>
                ))}
                {m.text && !jumbo && !pending && /https?:\/\//i.test(m.text) && <ChatLinkCard text={m.text} mine={mine} onLoaded={onLoaded} />}
                {/* On a computer: a smiley beside the message on hover opens the reactions. */}
                {!touch && !pending && (
                  <button
                    type="button"
                    aria-label={t.messages.react}
                    title={t.messages.react}
                    onClick={() => onMenu(m.id)}
                    className={`absolute top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-bg text-muted opacity-0 shadow-sm ring-1 ring-line/70 transition hover:text-ink focus:opacity-100 group-hover/msg:opacity-100 ${mine ? "right-full mr-2" : "left-full ml-2"}`}
                  >
                    <I.smile className="h-[18px] w-[18px]" />
                  </button>
                )}
              </div>
              {rx.length > 0 && <ReactionChips items={rx} viewerId={viewerId} mine={mine} lang={lang} onOpen={() => onDetails(m.id)} />}
              {failed ? (
                <span className="mt-0.5 flex items-center gap-1 px-1 text-[12px] font-medium text-orange">
                  <button type="button" onClick={() => onRetry(m)} className="tap inline-flex items-center gap-1 rounded-full py-1 pl-1 pr-2 active:scale-95">
                    <span aria-hidden="true" className="flex h-4 w-4 items-center justify-center rounded-full bg-orange text-[11px] font-bold leading-none text-white">!</span>
                    {lang === "fr" ? "Non envoyé · Réessayer" : "Not sent · Retry"}
                  </button>
                  <button type="button" aria-label={t.messages.delete} onClick={() => onDrop(m)} className="tap rounded-full p-1 text-muted active:scale-90">
                    <I.x className="h-3.5 w-3.5" />
                  </button>
                </span>
              ) : last ? (
                <span className={`mt-0.5 px-1 text-[11px] text-muted ${mine ? "text-right" : ""}`}>
                  {pending ? t.messages.sending : fmtTime(m.created_at)}
                  {m.edited_at && !pending && <> · {t.messages.edited}</>}
                  {mine && !pending && (() => {
                    const st = tickOf(m.created_at);
                    return <Ticks state={st} label={st === "read" ? t.messages.readByAll : st === "delivered" ? t.messages.delivered : t.messages.sent} />;
                  })()}
                </span>
              ) : (
                m.edited_at && <span className="mt-0.5 px-1 text-[11px] text-muted">{t.messages.edited}</span>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
});

export function Chat({ conversationId, viewerId, lang, initial, initialUrls, initialReactions, gifs, members, lastReadAt, initialReads, receipts, initialDelivered, isGroup: groupProp, canSend: mayWrite = true, closedNote = null }: Props) {
  const t = dict(lang);
  const [messages, setMessages] = useState(initial);
  const timeZone = useReaderZone();
  const [urls, setUrls] = useState<Record<string, string>>(initialUrls);
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  // Messages that could not leave (no network), kept in the list with a way to send them again.
  const [unsent, setUnsent] = useState<Record<string, Message>>({});
  const [menu, setMenu] = useState(false);
  // Photos picked from the library or the camera: full-screen review and markup before they go.
  const [reviewing, setReviewing] = useState<File[] | null>(null);
  // "Send" on the review screen: the message goes as soon as the photos are up (as in WhatsApp).
  const sendWhenUp = useRef(false);
  const [touch, setTouch] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The photos of one message open together, on the one that was tapped.
  const [viewing, setViewing] = useState<{ items: DmAttachment[]; at: DmAttachment } | null>(null);
  const [reactions, setReactions] = useState<MessageReaction[]>(initialReactions);
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [detailsFor, setDetailsFor] = useState<string | null>(null);
  const [reportFor, setReportFor] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [forwardFor, setForwardFor] = useState<string | null>(null);
  const [reads, setReads] = useState<Record<string, string | null>>(initialReads);
  const [delivered, setDelivered] = useState<Record<string, string | null>>(initialDelivered);
  // A message of the viewer's being edited in the message box, and what the box held before.
  const [editing, setEditing] = useState<Message | null>(null);
  const beforeEdit = useRef("");
  const editingRef = useRef(false);
  editingRef.current = Boolean(editing);
  // The message whose "delete for everyone / for me" choice is open.
  const [deleting, setDeleting] = useState<Message | null>(null);
  // Sitting at the newest message, and how many have arrived since leaving it.
  const [atBottom, setAtBottom] = useState(true);
  const [behind, setBehind] = useState(0);
  const atBottomRef = useRef(true);
  const router = useRouter();
  // The live channel is set up once; it refreshes through this, never through a stale router.
  const refreshRef = useRef(() => router.refresh());
  refreshRef.current = () => router.refresh();
  const ask = useConfirm();
  // The reply arrow shown beside a message being pulled to the right, and the heart of a double tap.
  const hintRef = useRef<HTMLSpanElement>(null);
  const burstRef = useRef<HTMLSpanElement>(null);
  const [, start] = useSafeTransition();
  const toast = useToast();
  const log = useRef<HTMLDivElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** The app's own picker sizes photos on the phone (standard or HD), as WhatsApp does. */
  const [nativeMedia, setNativeMedia] = useState(false);
  useEffect(() => {
    void nativeMediaAvailable().then(setNativeMedia);
  }, []);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [typing, setTyping] = useState<Record<string, Typing>>({});
  const [canVoice, setCanVoice] = useState(false);
  const channelRef = useRef<ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null>(null);
  const lastTyping = useRef(0);
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const isGroup = groupProp ?? members.length > 2;
  const g = groupWords(lang);
  // The message whose "Info" (read by, delivered to) is open.
  const [infoFor, setInfoFor] = useState<Message | null>(null);
  // "@ya" being typed in a group: the members it could be, above the message box.
  const [mentionQ, setMentionQ] = useState<string | null>(null);
  const handles = useMemo(() => new Set(isGroup ? members.map((m) => m.handle.toLowerCase()) : []), [isGroup, members]);
  const mentionable = mentionQ === null ? [] : members
    .filter((m) => m.id !== viewerId)
    .filter((m) => {
      const q = mentionQ.toLowerCase();
      return !q || m.handle.toLowerCase().startsWith(q) || m.display_name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q));
    })
    .slice(0, 6);

  // The camera choice only makes sense on phones and tablets; a desktop shows the file picker anyway.
  useEffect(() => {
    setTouch(window.matchMedia("(pointer: coarse)").matches);
    setCanVoice(voiceSupported());
  }, []);

  // A message begun here and left unsent comes back exactly as it was (lib/dm-drafts.ts), and what
  // is typed from now on is kept as it is written. Drafts never leave this phone.
  const restored = useRef(false);
  useEffect(() => {
    restored.current = false;
    const saved = getDraft(conversationId);
    if (saved) setText(saved);
    restored.current = true;
    if (!saved) return;
    requestAnimationFrame(() => {
      const el = areaRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 148) + "px";
    });
  }, [conversationId]);
  // The text of a message being edited is not a draft of a new one. Words typed just before
  // leaving are written at once rather than lost with the timer (lib/use-draft-saver.ts).
  const draftSaver = useDraftSaver(conversationId, text, setDraft, () => restored.current && !editingRef.current, 200);

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  /** A stored row of a message on screen, as it is now: deleted (emptied) or with its edited text. */
  const applyRow = useCallback((row: Message) => {
    if (!row?.id) return;
    if (row.deleted_at) {
      setMessages((m) => (m.some((x) => x.id === row.id) ? m.filter((x) => x.id !== row.id) : m));
      setReactions((cur) => cur.filter((r) => r.message_id !== row.id));
      setReplyTo((q) => (q?.id === row.id ? null : q));
      return;
    }
    setMessages((m) => (m.some((x) => x.id === row.id) ? m.map((x) => (x.id === row.id ? { ...x, text: row.text, edited_at: row.edited_at ?? null } : x)) : m));
  }, []);

  /** Read one message again: changed, deleted, or no longer the viewer's to see. */
  const refetchOne = useCallback(async (id: string) => {
    const { data, error } = await supabaseBrowser().from("messages").select("*").eq("id", id).maybeSingle();
    if (error) return;
    if (!data) {
      setMessages((m) => m.filter((x) => x.id !== id));
      setReactions((cur) => cur.filter((r) => r.message_id !== id));
      return;
    }
    applyRow(data as Message);
  }, [applyRow]);

  /** Read the latest stored messages and add any that are not on screen yet. */
  const catchUp = useCallback(async () => {
    const { data, error } = await supabaseBrowser()
      .from("messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error || !data) return;
    const rows = (data as Message[]).reverse();
    // Messages deleted for everyone since this screen was built (their rows stay, emptied).
    const oldest = messagesRef.current.find((x) => !x.id.startsWith("tmp-"))?.created_at;
    const { data: del } = oldest
      ? await supabaseBrowser().from("messages").select("id").eq("conversation_id", conversationId).not("deleted_at", "is", null).gte("created_at", oldest).limit(200)
      : { data: [] as { id: string }[] };
    const gone = new Set(((del ?? []) as { id: string }[]).map((d) => d.id));
    setMessages((m) => syncMessages(m, rows, gone));
    // The reactions of those messages, as stored now (a removal may have been missed).
    const ids = rows.filter((r) => !r.id.startsWith("tmp-")).map((r) => r.id);
    if (ids.length) {
      void supabaseBrowser().from("message_reactions").select("message_id, user_id, emoji").eq("conversation_id", conversationId).in("message_id", ids).then(({ data: rx, error: rxErr }: { data: MessageReaction[] | null; error: unknown }) => {
        if (rxErr || !rx) return;
        const seen = new Set(ids);
        setReactions((cur) => [...cur.filter((r) => !seen.has(r.message_id)), ...rx]);
      });
    }
    // How far the others have read. Read here rather than only over Realtime: whether this table
    // is published is not something the chat should depend on for a tick.
    void supabaseBrowser().from("conversation_members").select("user_id, read_receipt_at, delivered_at").eq("conversation_id", conversationId).is("left_at", null).then(({ data: mem }: { data: { user_id: string; read_receipt_at: string | null; delivered_at: string | null }[] | null }) => {
      if (!mem) return;
      const others = mem.filter((m) => m.user_id !== viewerId);
      setReads(Object.fromEntries(others.map((m) => [m.user_id, m.read_receipt_at])));
      setDelivered(Object.fromEntries(others.map((m) => [m.user_id, m.delivered_at ?? null])));
    });
    const paths = rows.flatMap((r) => pathsToSign(r.media));
    if (paths.length) {
      const missing = Array.from(new Set(paths.filter((p) => !urlsRef.current[p])));
      if (missing.length) void signPaths(missing, DM_URL_TTL).then((signed) => setUrls((v) => ({ ...signed, ...v })));
    }
  }, [conversationId, viewerId]);

  // Live delivery: new rows in this conversation arrive over Supabase Realtime.
  useEffect(() => {
    const supabase = supabaseBrowser();
    const onReactionRow = (payload: { new: Partial<MessageReaction> }) => {
      const r = payload.new;
      if (!r?.message_id || !r.user_id || !r.emoji || r.user_id === viewerId) return;
      setReactions((cur) => applyReaction(cur, r.message_id!, r.user_id!, r.emoji!));
    };
    const channel = supabase
      .channel(`conv-${conversationId}`, { config: { broadcast: { self: false } } })
      // "Typing" and "recording a voice note" signals: ephemeral, never stored.
      .on("broadcast", { event: "typing" }, ({ payload }: { payload: { user_id?: string; kind?: string } }) => {
        const uid = payload?.user_id;
        if (!uid || uid === viewerId) return;
        setTyping((t) => {
          const next = { ...t };
          if (payload.kind === "stop") delete next[uid];
          else next[uid] = { kind: payload.kind === "voice" ? "voice" : "text", until: Date.now() + TYPING_TTL };
          return next;
        });
      })
      // Reactions: set, changed or removed by another member (removals only travel this way).
      .on("broadcast", { event: "reaction" }, ({ payload }: { payload: { message_id?: string; user_id?: string; emoji?: string | null } }) => {
        const { message_id, user_id } = payload ?? {};
        if (!message_id || !user_id || user_id === viewerId) return;
        setReactions((cur) => applyReaction(cur, message_id, user_id, typeof payload.emoji === "string" ? payload.emoji : null));
      })
      .on("postgres_changes", { event: "INSERT", schema: "politique", table: "message_reactions", filter: `conversation_id=eq.${conversationId}` }, onReactionRow)
      .on("postgres_changes", { event: "UPDATE", schema: "politique", table: "message_reactions", filter: `conversation_id=eq.${conversationId}` }, onReactionRow)
      // How far another member has read, when they let it be shown.
      .on("postgres_changes", { event: "UPDATE", schema: "politique", table: "conversation_members", filter: `conversation_id=eq.${conversationId}` }, (payload: { new: { user_id?: string; read_receipt_at?: string | null; delivered_at?: string | null; left_at?: string | null } }) => {
        const r = payload.new;
        if (!r?.user_id || r.user_id === viewerId) return;
        // Someone who left no longer counts for the ticks (0033).
        if (r.left_at) {
          const drop = <T,>(cur: Record<string, T>) => { const next = { ...cur }; delete next[r.user_id!]; return next; };
          setReads(drop);
          setDelivered(drop);
          return;
        }
        setReads((cur) => ({ ...cur, [r.user_id!]: r.read_receipt_at ?? null }));
        if ("delivered_at" in r) setDelivered((cur) => ({ ...cur, [r.user_id!]: r.delivered_at ?? null }));
      })
      // A message edited or deleted by its sender. The row arrives as stored: emptied and dated
      // when deleted, with its new text when edited.
      .on("postgres_changes", { event: "UPDATE", schema: "politique", table: "messages", filter: `conversation_id=eq.${conversationId}` }, (payload: { new: Message }) => applyRow(payload.new))
      // The same news by the shortest road, in case the database's own stream is slow: only the
      // message's id travels, and its stored row is read back under the members-only rules.
      .on("broadcast", { event: "changed" }, ({ payload }: { payload: { id?: string } }) => {
        if (payload?.id) void refetchOne(payload.id);
      })
      .on("postgres_changes", { event: "INSERT", schema: "politique", table: "messages", filter: `conversation_id=eq.${conversationId}` }, (payload: { new: Message }) => {
        const row = payload.new;
        // A line saying the group changed (name, photo, members, admins): the header and the
        // members follow, from the server.
        if (row.kind === "system") refreshRef.current();
        // The viewer's own message is already on screen: the stored row brings the server's time.
        setMessages((m) => (m.some((x) => x.id === row.id) ? m.map((x) => (x.id === row.id ? { ...x, ...row } : x)) : mergeMessages(m, [row])));
        const missing = pathsToSign(row.media);
        if (missing.length) {
          void signPaths(missing, DM_URL_TTL).then((signed) => setUrls((u) => ({ ...signed, ...u })));
        }
        if (row.sender_id !== viewerId) {
          // Reading further up: the list stays where it is, and the button says how many arrived.
          if (!atBottomRef.current) setBehind((n) => n + 1);
          void markConversationRead(conversationId).catch(() => undefined);
          setTyping((t) => {
            if (!t[row.sender_id]) return t;
            const next = { ...t };
            delete next[row.sender_id];
            return next;
          });
        }
      });
    channelRef.current = channel;
    // Join only once the member's session is on the live connection: joined too early, the
    // server checks the filters as a visitor and refuses them, and no message arrives live.
    let gone = false;
    void realtimeAuthReady(supabase).then(() => {
      if (gone) return;
      // Each (re)connection may have missed rows: fetch them.
      channel.subscribe((status: string) => {
        if (status === "SUBSCRIBED") void catchUp();
      });
    });
    return () => {
      gone = true;
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [conversationId, viewerId, catchUp, applyRow, refetchOne]);

  // Coming back to the conversation (the browser keeps pages for 30 s, see next.config.js) or
  // back to the app after the phone was locked: the page on screen can be older than the
  // conversation, so read the latest messages again instead of trusting it.
  useEffect(() => {
    void catchUp();
    // The kept page did not mark the conversation read on the server this time.
    void markConversationRead(conversationId).catch(() => undefined);
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      void catchUp();
      void markConversationRead(conversationId).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("online", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("online", onShow);
    };
  }, [catchUp, conversationId]);

  // Signals expire on their own if the other person stops without sending.
  const typingNow = Object.entries(typing).filter(([, v]) => v.until > Date.now());
  useEffect(() => {
    if (!Object.keys(typing).length) return;
    const id = window.setInterval(() => setTyping((t) => {
      const now = Date.now();
      const live = Object.entries(t).filter(([, v]) => v.until > now);
      return live.length === Object.keys(t).length ? t : Object.fromEntries(live);
    }), 1000);
    return () => window.clearInterval(id);
  }, [typing]);

  const signal = useCallback((kind: "text" | "voice" | "stop", force = false) => {
    const ch = channelRef.current;
    if (!ch) return;
    const now = Date.now();
    if (kind !== "stop" && !force && now - lastTyping.current < TYPING_EVERY) return;
    lastTyping.current = kind === "stop" ? 0 : now;
    void ch.send({ type: "broadcast", event: "typing", payload: { user_id: viewerId, kind } });
  }, [viewerId]);

  const toBottom = useCallback(() => {
    // Scroll the message list itself, never the page (scrollIntoView also moved the whole page on iPhone).
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, []);
  /**
   * The first message the viewer had not read when this screen was built. It is decided once: new
   * messages arriving must not move the line, and reading on must not make it vanish mid-scroll.
   */
  const firstUnreadRef = useRef<string | null | undefined>(undefined);
  if (firstUnreadRef.current === undefined) {
    const at = initial.findIndex((m) => m.sender_id !== viewerId && (!lastReadAt || m.created_at > lastReadAt));
    // Only worth a line and a jump when there is more than a message or two to catch up on.
    firstUnreadRef.current = at >= 0 && initial.length - at > 2 ? initial[at].id : null;
  }
  const firstUnread = firstUnreadRef.current;

  /**
   * Where the conversation opens, and where it goes afterwards. It opens on the first message not
   * yet read when there are several, otherwise on the newest. After that, a new message only pulls
   * the list down for a reader who is already at the bottom, or who has just sent it; someone
   * reading further up stays where they are and is told what arrived.
   */
  const opened = useRef(false);
  useLayoutEffect(() => {
    const el = log.current;
    if (!opened.current) {
      opened.current = true;
      const first = firstUnread && el ? el.querySelector<HTMLElement>(`[data-mid="${firstUnread}"]`) : null;
      if (el && first) {
        // The header floats over the top of the list: land below it.
        const pad = Number.parseFloat(getComputedStyle(el).paddingTop) || 0;
        el.scrollTop = Math.max(0, first.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - pad - 16);
        atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        setAtBottom(atBottomRef.current);
        return;
      }
      toBottom();
      return;
    }
    const all = messagesRef.current;
    if (atBottomRef.current || all[all.length - 1]?.sender_id === viewerId) toBottom();
  }, [messages.length, firstUnread, toBottom, viewerId]);

  // Whether the newest message is in view, so the list knows when to follow and when to hold.
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      if (near !== atBottomRef.current) {
        atBottomRef.current = near;
        setAtBottom(near);
      }
      if (near) setBehind(0);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  // The "…" bubble appearing keeps the bottom in view when the reader is already there.
  const typingCount = typingNow.length;
  useEffect(() => {
    const el = log.current;
    if (typingCount && el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [typingCount]);

  // Opening or closing the emoji panel resizes the list: stay at the newest message.
  useEffect(() => {
    const el = log.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 480) requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
  }, [panel]);

  // A photo that finishes loading near the bottom keeps the newest message in view.
  const onMediaLoaded = useCallback(() => {
    const el = log.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 480) el.scrollTop = el.scrollHeight;
  }, []);

  /** Answer this message in particular: it is quoted above the message box, and the keyboard opens. */
  const startReply = useCallback((m: Message) => {
    if (m.id.startsWith("tmp-")) return;
    haptic("light");
    setMenuFor(null);
    setPanel(null);
    setReplyTo(m);
    requestAnimationFrame(() => areaRef.current?.focus());
  }, []);

  const others = useMemo(() => members.filter((m) => m.id !== viewerId).map((m) => m.id), [members, viewerId]);
  /**
   * Where a message of the viewer's stands for everyone else. Reading counts as receiving. Read
   * shows only to a member who sends receipts of their own, as on WhatsApp.
   */
  const tickOf = useCallback((iso: string): TickState => {
    if (!others.length) return "sent";
    if (receipts && others.every((id) => reached(reads[id], iso))) return "read";
    if (others.every((id) => reached(delivered[id], iso) || reached(reads[id], iso))) return "delivered";
    return "sent";
  }, [others, receipts, reads, delivered]);

  /** Photos from the app's picker, already sized on the phone, then the review screen; the page's picker without the app. */
  async function pickPhotos(hd: boolean) {
    let failed = 0;
    const files = await pickNative({ limit: Math.max(1, DM_MAX_FILES - drafts.length), hd, onFailed: (n) => { failed = n; } });
    if (files === null) libraryRef.current?.click();
    else if (files.length) void addFiles(files, true);
    // After addFiles, which clears the last message.
    if (failed) setError(unreadable(failed, lang));
  }

  async function addFiles(list: FileList | File[] | null, review = false) {
    setMenu(false);
    if (!list?.length) return;
    setError(null);
    const room = DM_MAX_FILES - drafts.length;
    let files = Array.from(list);
    if (review && files.some(reviewable)) {
      // The photos wait on the review screen; anything else goes on now.
      setReviewing(files.filter(reviewable).slice(0, Math.max(1, room)));
      files = files.filter((f) => !reviewable(f));
      if (!files.length) return;
    }
    if (files.length > room) setError(t.messages.tooMany);
    for (const file of files.slice(0, Math.max(0, room))) {
      if (isVideo(file.type, file.name)) {
        setError(t.messages.noVideo);
        continue;
      }
      const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const p = await prepare(file);
      if (tooBig(p)) {
        setError(`${file.name} : ${t.messages.tooBig}`);
        continue;
      }
      const preview = URL.createObjectURL(p.blob);
      setDrafts((d) => [...d, { key, preview, name: p.name, kind: p.kind, status: "uploading", file }]);
      void upload(conversationId, viewerId, p)
        .then((att) => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, status: "done", att } : x))))
        .catch(() => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, status: "error" } : x))));
    }
  }

  function retry(key: string) {
    const d = drafts.find((x) => x.key === key);
    if (!d) return;
    setDrafts((all) => all.filter((x) => x.key !== key));
    const dt = new DataTransfer();
    dt.items.add(d.file);
    URL.revokeObjectURL(d.preview);
    void addFiles(dt.files);
  }

  function removeDraft(key: string) {
    setDrafts((d) => {
      const x = d.find((y) => y.key === key);
      if (x) {
        URL.revokeObjectURL(x.preview);
        if (x.att) void removeUploaded(x.att.path);
      }
      return d.filter((y) => y.key !== key);
    });
  }

  const uploading = drafts.some((d) => d.status === "uploading");
  const ready = drafts.filter((d) => d.status === "done" && d.att);
  const canSend = editing ? text.trim().length > 0 : !uploading && (text.trim().length > 0 || ready.length > 0);

  function sendVoice(note: VoiceNote | null) {
    signal("stop");
    // Never fail in silence: say why nothing was sent.
    if (!note) {
      setError(t.messages.voiceEmpty);
      return;
    }
    if (note.duration < 0.8 && note.blob.size < 4000) {
      setError(t.messages.voiceShort);
      return;
    }
    setError(null);
    const ext = note.mime.includes("mp4") || note.mime.includes("aac") ? "m4a" : note.mime.includes("ogg") ? "ogg" : "webm";
    const name = `vocal-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.${ext}`;
    // On screen at once, playing from the phone, like a photo or a text: it goes up behind, and if
    // the network fails it stays there with "Not sent, retry" instead of being lost.
    const id = nextTmpId();
    const local: DmAttachment = { type: "file", path: id, name, size: note.blob.size, mime: note.mime, voice: true, duration: Math.round(note.duration * 10) / 10, peaks: note.peaks };
    setUrls((u) => ({ ...u, [id]: URL.createObjectURL(note.blob) }));
    const tmp: Message = { id, conversation_id: conversationId, sender_id: viewerId, text: "", media: [local], created_at: new Date().toISOString(), deleted_at: null };
    setMessages((m) => [...m, tmp]);
    void note.blob.arrayBuffer().then((bytes) => deliver(tmp, undefined, { bytes, mime: note.mime, name }));
  }

  const voice = useVoiceRecorder((note) => void sendVoice(note));
  const recording = voice.state !== "idle";
  // Tell the other side every few seconds that a voice note is being recorded (not while paused).
  useEffect(() => {
    if (voice.state !== "recording") return;
    signal("voice", true);
    const id = window.setInterval(() => signal("voice", true), TYPING_EVERY);
    return () => window.clearInterval(id);
  }, [voice.state, signal]);

  async function startVoice() {
    setMenu(false);
    setError(null);
    try {
      await voice.start();
    } catch (e) {
      setError((e as Error).message === "denied" ? t.messages.micDenied : t.messages.noVoice);
    }
  }

  /**
   * Sends a message already shown in the list. It is kept on this phone until the server has it
   * (lib/dm-outbox.ts). When the network fails, the bubble stays with "Not sent, tap to retry" (as
   * WhatsApp and iMessage do) instead of vanishing, and it goes out by itself when the connection
   * comes back, here or from any other screen. A refusal from the server hands the words back
   * through `refused`; without it (a voice note, a message from an earlier visit) the bubble stays.
   */
  function deliver(tmp: Message, refused?: () => void, sound?: KeptSound) {
    setUnsent((u) => { if (!(tmp.id in u)) return u; const n = { ...u }; delete n[tmp.id]; return n; });
    start(async () => {
      const r = await sendKept({ id: tmp.id, viewer: viewerId, conversation: conversationId, message: tmp, sound, at: Date.now() });
      if (!r.ok) {
        haptic("error");
        if (r.error !== "network") {
          setError(errorText(r.error, lang, t.common.error));
          if (refused) {
            void letGo(tmp.id);
            setMessages((m) => m.filter((x) => x.id !== tmp.id));
            refused();
            return;
          }
        }
        setUnsent((u) => ({ ...u, [tmp.id]: tmp }));
        return;
      }
      const id = r.id;
      if (!id) {
        // Another tab had sent it: its stored copy comes in.
        setMessages((m) => m.filter((x) => x.id !== tmp.id));
        void catchUp();
        return;
      }
      setMessages((m) => (m.some((x) => x.id === id) ? m.filter((x) => x.id !== tmp.id) : m.map((x) => (x.id === tmp.id ? { ...x, id } : x))));
    });
  }
  const unsentRef = useRef(unsent);
  unsentRef.current = unsent;
  // Back online: what did not leave goes now, in the order it was written.
  useEffect(() => {
    const again = () => {
      const shown = new Set(messagesRef.current.map((m) => m.id));
      const all = Object.values(unsentRef.current).filter((m) => shown.has(m.id)).sort((a, b) => a.created_at.localeCompare(b.created_at));
      for (const m of all) deliver(m);
    };
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // What was written here on an earlier visit and never left: back on screen, and on its way again.
  useEffect(() => {
    let gone = false;
    openChats.add(conversationId);
    // A voice note is up: its bubble keeps playing from the phone, under its stored name.
    const onUp = (e: Event) => {
      const { id, from, media } = (e as CustomEvent<{ id: string; from: string; media: DmAttachment[] }>).detail;
      setUrls((u) => (u[from] ? { ...u, [media[0].path]: u[from] } : u));
      setMessages((m) => m.map((x) => (x.id === id ? { ...x, media } : x)));
    };
    window.addEventListener(UPLOADED, onUp);
    void waiting(viewerId, conversationId).then((all) => {
      if (gone) return;
      const shown = new Set(messagesRef.current.map((m) => m.id));
      const back = all.filter((k) => !shown.has(k.id));
      if (!back.length) return;
      const local: Record<string, string> = {};
      for (const k of back) if (k.sound) local[(k.message.media as DmAttachment[])[0].path] = URL.createObjectURL(new Blob([k.sound.bytes], { type: k.sound.mime }));
      setUrls((u) => ({ ...local, ...u }));
      // At the end, where it will be once it leaves.
      const now = Date.now();
      const items = back.map((k, i) => ({ kept: k, m: { ...k.message, created_at: new Date(now + i).toISOString() } }));
      setMessages((m) => [...m, ...items.map((x) => x.m)]);
      const paths = back.filter((k) => !k.sound).flatMap((k) => pathsToSign(k.message.media)).filter((p) => !urlsRef.current[p]);
      if (paths.length) void signPaths(paths, DM_URL_TTL).then((signed) => setUrls((u) => ({ ...signed, ...u })), () => undefined);
      for (const { kept, m } of items) {
        if (leavesAlone(kept) && navigator.onLine) deliver(m);
        else setUnsent((u) => ({ ...u, [m.id]: m }));
      }
    });
    return () => {
      gone = true;
      openChats.delete(conversationId);
      window.removeEventListener(UPLOADED, onUp);
    };
  }, [conversationId, viewerId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Leaving with words this phone could not keep (private browsing): they wait in the message box.
  useEffect(() => () => {
    // Still on screen only: one whose stored copy came in did arrive, and one let go was let go.
    const shown = new Set(messagesRef.current.map((m) => m.id));
    const lost = Object.values(unsentRef.current).filter((m) => shown.has(m.id) && !isKept(m.id) && m.text.trim());
    if (lost.length) setDraft(conversationId, [...lost.map((m) => m.text.trim()), getDraft(conversationId)].filter((x) => x.trim()).join("\n"));
    for (const m of lost) void letGo(m.id);
  }, [conversationId]);
  function dropUnsent(m: Message) {
    haptic("light");
    void letGo(m.id);
    // A voice note that was already up has no message to belong to any more.
    for (const a of attachmentsOf(m.media)) if (a.voice && !a.path.startsWith("tmp-")) void removeUploaded(a.path);
    setUnsent((u) => { const n = { ...u }; delete n[m.id]; return n; });
    setMessages((list) => list.filter((x) => x.id !== m.id));
  }

  useEffect(() => {
    if (!sendWhenUp.current || uploading || !drafts.length) return;
    sendWhenUp.current = false;
    // A photo that failed to go up stays in the box with its retry button; nothing is sent half.
    if (drafts.some((d) => d.status === "error")) return;
    send();
  });

  const spent = useRef(false);
  spent.current = false;
  function send() {
    // Two taps before the screen has redrawn (a busy phone) both see the same words: once is enough.
    if (!canSend || spent.current) return;
    if (editing) {
      void saveEdit();
      return;
    }
    spent.current = true;
    haptic("light");
    const body = text.trim();
    const media = ready.map((d) => d.att!);
    const sent = drafts;
    setError(null);
    signal("stop");
    // The sender sees their own photos at once from the local copies.
    setUrls((u) => {
      const next = { ...u };
      for (const d of ready) {
        if (!next[d.att!.path]) next[d.att!.path] = d.preview;
        // Keeps the bubble on the local copy instead of swapping to the light copy's link.
        if (d.att!.preview && !next[copyPath(d.att!.path)]) next[copyPath(d.att!.path)] = d.preview;
      }
      return next;
    });
    const quoted = replyTo;
    const tmp: Message = {
      id: nextTmpId(), conversation_id: conversationId, sender_id: viewerId, text: body, media, created_at: new Date().toISOString(), deleted_at: null, reply_to: quoted?.id ?? null,
      // In a group, the members whose @handle is in the text: they are told even if they muted it.
      mentions: isGroup ? mentionedIds(body, members.filter((m) => m.id !== viewerId)) : [],
    };
    setMentionQ(null);
    setMessages((m) => [...m, tmp]);
    setText("");
    setReplyTo(null);
    // Cleared here and not left to the delayed save: leaving the conversation straight after
    // sending would otherwise keep the sent words as a draft.
    draftSaver.discard();
    clearDraft(conversationId);
    if (areaRef.current) areaRef.current.style.height = "";
    setDrafts((d) => d.filter((x) => x.status === "error"));
    deliver(tmp, () => {
      // Refused for good (blocked, not allowed): the words go back in the box, after anything
      // typed since, and the photos back above it.
      setText((cur) => (cur.trim() ? `${body}\n${cur}` : body));
      setReplyTo((r) => r ?? quoted);
      setDrafts((d) => [...sent.filter((x) => x.status === "done"), ...d]);
    });
    // One message after another without the keyboard sliding away in between.
    areaRef.current?.focus({ preventScroll: true });
  }

  /** The viewer's reaction: the same emoji again removes it, another one replaces it. */
  async function react(messageId: string, emoji: string | null, keep = false) {
    if (messageId.startsWith("tmp-")) return;
    const before = reactions;
    const current = before.find((r) => r.message_id === messageId && r.user_id === viewerId)?.emoji ?? null;
    // A double tap only ever likes: tapping twice on a message already liked leaves the heart.
    if (keep && emoji === current) return;
    const next = emoji && emoji !== current ? emoji : null;
    setReactions((cur) => applyReaction(cur, messageId, viewerId, next));
    if (next) haptic("selection");
    const { error: err } = await supabaseBrowser().rpc("set_message_reaction", { mid: messageId, reaction: next });
    if (err) {
      setReactions(before);
      setError(t.messages.reactError);
      return;
    }
    void channelRef.current?.send({ type: "broadcast", event: "reaction", payload: { message_id: messageId, user_id: viewerId, emoji: next } });
  }

  /** Tells the other members' open screens that a message changed; only its id travels. */
  const announce = (id: string) => void channelRef.current?.send({ type: "broadcast", event: "changed", payload: { id } });

  /** Your own message, back in the message box to be corrected. What was being written waits. */
  function startEdit(m: Message) {
    if (m.id.startsWith("tmp-") || !m.text) return;
    haptic("light");
    setMenuFor(null);
    setPanel(null);
    setMenu(false);
    setReplyTo(null);
    if (!editing) beforeEdit.current = text;
    setEditing(m);
    setText(m.text);
    requestAnimationFrame(() => {
      const el = areaRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 148) + "px";
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }

  function stopEdit() {
    setEditing(null);
    setText(beforeEdit.current);
    beforeEdit.current = "";
    requestAnimationFrame(() => {
      const el = areaRef.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = el.value ? Math.min(el.scrollHeight, 148) + "px" : "";
    });
  }

  async function saveEdit() {
    const m = editing;
    if (!m) return;
    const body = text.trim();
    stopEdit();
    if (!body || body === m.text) return;
    haptic("light");
    setError(null);
    const was = { text: m.text, edited_at: m.edited_at ?? null };
    setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, text: body, edited_at: new Date().toISOString() } : x)));
    const { data, error: err } = await supabaseBrowser().rpc("edit_message", { mid: m.id, new_text: body });
    if (err || !data) {
      haptic("error");
      setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, ...was } : x)));
      setError(err?.message?.includes("edit_window") ? t.messages.editWindow : t.common.error);
      return;
    }
    applyRow(data as Message);
    announce(m.id);
  }

  /** Delete for everyone (the sender's own) or only from the viewer's screens. */
  async function removeMessage(m: Message, all: boolean) {
    if (m.id.startsWith("tmp-")) return;
    setError(null);
    const before = { list: messagesRef.current, rx: reactions };
    setMessages((list) => list.filter((x) => x.id !== m.id));
    setReactions((cur) => cur.filter((r) => r.message_id !== m.id));
    if (replyTo?.id === m.id) setReplyTo(null);
    if (editing?.id === m.id) stopEdit();
    const { data, error: err } = await supabaseBrowser().rpc("delete_message", { mid: m.id, for_all: all });
    if (err) {
      haptic("error");
      setMessages((list) => (list.some((x) => x.id === m.id) ? list : mergeMessages(list, before.list.filter((x) => x.id === m.id))));
      setReactions(before.rx);
      setError(t.common.error);
      return;
    }
    if (all) {
      // The photos, files and voice notes go too, not only the row that pointed to them.
      for (const a of attachmentsOf(data)) void removeUploaded(a.path);
      announce(m.id);
    }
  }

  /**
   * A sticker or a GIF goes at once, as its own message. While a message is being answered it
   * goes as that answer, quoted above it, like any other reply.
   */
  function sendSpecial(item: DmMedia) {
    setError(null);
    signal("stop");
    haptic("light");
    const quoted = replyTo;
    setReplyTo(null);
    const tmp: Message = { id: nextTmpId(), conversation_id: conversationId, sender_id: viewerId, text: "", media: [item], created_at: new Date().toISOString(), deleted_at: null, reply_to: quoted?.id ?? null };
    setMessages((m) => [...m, tmp]);
    deliver(tmp, () => setReplyTo((r) => r ?? quoted));
  }

  /** Put an emoji where the cursor was. On phones the keyboard stays closed while the panel is open. */
  function insertEmoji(e: string) {
    const el = areaRef.current;
    const at = el ? [el.selectionStart ?? text.length, el.selectionEnd ?? text.length] : [text.length, text.length];
    const value = (text.slice(0, at[0]) + e + text.slice(at[1])).slice(0, 4000);
    setText(value);
    signal("text");
    requestAnimationFrame(() => {
      if (!el) return;
      const caret = at[0] + e.length;
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 148) + "px";
      if (!touch) el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  /**
   * Gestures on a message, on a phone. Everything is painted from the touch handlers themselves,
   * straight on the bubble, without going through React: a render per finger movement would lag
   * behind the finger.
   * - Rest a finger on a message: it sinks a little, then lifts out with its reactions and actions.
   * - Pull it to the right: it follows the finger, the reply arrow grows in the space it leaves,
   *   and letting go past the mark answers it, as on WhatsApp.
   * - Tap it twice: a heart, as on Instagram.
   * Touch events, not pointer events: the phone cancels a pointer gesture after a few points.
   */
  const actions = useRef({ startReply, react, mineOf: (id: string) => messagesRef.current.find((x) => x.id === id) });
  actions.current = { startReply, react, mineOf: (id: string) => messagesRef.current.find((x) => x.id === id) };
  const suppress = useRef(0);
  useEffect(() => {
    const list = log.current;
    if (!list) return;
    type G = { id: string; el: HTMLElement; x: number; y: number; t: number; lock: "x" | "y" | null; dx: number; timer: number; fired: boolean; ready: boolean; trail: { t: number; x: number }[]; mid: number; left: number };
    let g: G | null = null;
    let last: { id: string; t: number; x: number; y: number } | null = null;
    const hint = hintRef.current;

    const rest = (el: HTMLElement, ms = 200) => {
      el.style.transition = `transform ${ms}ms cubic-bezier(.2,.9,.25,1)`;
      el.style.transform = "";
      window.setTimeout(() => { if (!g || g.el !== el) el.style.transition = ""; }, ms + 30);
    };
    const hideHint = () => {
      if (!hint) return;
      hint.style.transition = "opacity .18s ease";
      hint.style.opacity = "0";
      hint.classList.remove("is-ready");
    };
    const fire = () => {
      const cur = g;
      if (!cur || cur.lock) return;
      cur.fired = true;
      haptic("medium");
      (document.activeElement as HTMLElement | null)?.blur?.();
      setPanel(null);
      cur.el.style.transition = "none";
      cur.el.style.transform = "";
      setMenuFor(cur.id);
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        if (g) { window.clearTimeout(g.timer); rest(g.el); hideHint(); g = null; }
        return;
      }
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-mid]");
      if (!el || !list.contains(el)) return;
      const id = el.dataset.mid!;
      if (id.startsWith("tmp-")) return;
      const p = e.touches[0];
      g = { id, el, x: p.clientX, y: p.clientY, t: e.timeStamp, lock: null, dx: 0, timer: window.setTimeout(fire, LONG_PRESS), fired: false, ready: false, trail: [{ t: e.timeStamp, x: p.clientX }], mid: 0, left: 0 };
      // It starts to sink only once it is clear the finger is resting, not scrolling past.
      el.style.transition = `transform ${LONG_PRESS - 120}ms cubic-bezier(.3,0,.3,1) 120ms`;
      el.style.transform = "scale(0.96)";
    };
    const onMove = (e: TouchEvent) => {
      const cur = g;
      if (!cur || cur.fired) return;
      const p = e.touches[0];
      const dx = p.clientX - cur.x;
      const dy = p.clientY - cur.y;
      if (!cur.lock) {
        if (Math.hypot(dx, dy) < 8) return;
        window.clearTimeout(cur.timer);
        if (dx > 0 && dx > Math.abs(dy) * 1.2) {
          cur.lock = "x";
          cur.el.style.transition = "none";
          const lr = list.getBoundingClientRect();
          const r = cur.el.getBoundingClientRect();
          cur.mid = r.top - lr.top + list.scrollTop + r.height / 2;
          cur.left = r.left - lr.left;
          if (hint) {
            hint.style.transition = "none";
            hint.style.opacity = "0";
          }
        } else {
          cur.lock = "y";
          rest(cur.el, 140);
          g = null;
          return;
        }
      }
      if (e.cancelable) e.preventDefault();
      // Point for point up to the mark, then it gives more and more, without a hard stop.
      const over = dx - REPLY_PULL;
      const x = dx <= 0 ? -(-dx) / (1 + -dx / 24) : dx <= REPLY_PULL ? dx : REPLY_PULL + over / (1 + over / 90);
      cur.dx = x;
      cur.el.style.transform = `translate3d(${x}px,0,0)`;
      cur.trail.push({ t: e.timeStamp, x: p.clientX });
      if (cur.trail.length > 8) cur.trail.shift();
      if (hint) {
        const k = Math.max(0, Math.min(1, x / REPLY_PULL));
        hint.style.opacity = String(k);
        // In the middle of the space the message leaves behind it.
        hint.style.transform = `translate3d(${cur.left + Math.max(0, x) / 2 - 16}px,${cur.mid - 16}px,0) scale(${0.4 + 0.6 * k})`;
      }
      const ready = x >= REPLY_PULL;
      if (ready !== cur.ready) {
        cur.ready = ready;
        hint?.classList.toggle("is-ready", ready);
        if (ready) haptic("selection");
      }
    };
    const onEnd = (e: TouchEvent) => {
      const cur = g;
      if (!cur) return;
      g = null;
      window.clearTimeout(cur.timer);
      if (cur.fired) {
        // The finger lifting off is not a tap: without this, the click it makes lands on the veil
        // that just opened under it and closes the menu again.
        if (e.cancelable) e.preventDefault();
        suppress.current = performance.now() + 600;
        return;
      }
      if (cur.lock === "x") {
        suppress.current = performance.now() + 400;
        // Back to its place from the finger's own speed: a quick flick back is not slowed down.
        const tail = cur.trail[cur.trail.length - 1];
        const from = cur.trail.find((q) => tail.t - q.t <= 100) ?? tail;
        const v = tail.t > from.t && e.timeStamp - tail.t < 90 ? (tail.x - from.x) / (tail.t - from.t) : 0;
        const ms = 300;
        const k = cur.dx > 0 && v < 0 ? Math.max(0.3, Math.min(3, (-v * ms) / cur.dx)) : 0.3;
        cur.el.style.transition = `transform ${ms}ms cubic-bezier(0.25,${(0.25 * k).toFixed(3)},0.2,1)`;
        cur.el.style.transform = "";
        window.setTimeout(() => { if (!g || g.el !== cur.el) cur.el.style.transition = ""; }, ms + 30);
        hideHint();
        if (cur.ready) {
          const m = actions.current.mineOf(cur.id);
          if (m) actions.current.startReply(m);
        }
        return;
      }
      rest(cur.el, 160);
      if (e.type !== "touchend" || cur.lock) return;
      // A tap. Two in a row on the same message, not on a photo or a button: a heart.
      const p = e.changedTouches[0];
      if (!p || (e.target as HTMLElement | null)?.closest?.("button, a, audio, [role=slider]")) {
        last = null;
        return;
      }
      if (last && last.id === cur.id && e.timeStamp - last.t < 320 && Math.hypot(p.clientX - last.x, p.clientY - last.y) < 30) {
        last = null;
        if (e.cancelable) e.preventDefault();
        haptic("light");
        const burst = burstRef.current;
        if (burst) {
          const lr = list.getBoundingClientRect();
          burst.style.left = `${p.clientX - lr.left - 22}px`;
          burst.style.top = `${p.clientY - lr.top + list.scrollTop - 22}px`;
          burst.classList.remove("is-on");
          void burst.offsetWidth;
          burst.classList.add("is-on");
        }
        void actions.current.react(cur.id, "❤️", true);
        return;
      }
      last = { id: cur.id, t: e.timeStamp, x: p.clientX, y: p.clientY };
    };
    list.addEventListener("touchstart", onStart, { passive: true });
    list.addEventListener("touchmove", onMove, { passive: false });
    list.addEventListener("touchend", onEnd);
    list.addEventListener("touchcancel", onEnd);
    return () => {
      list.removeEventListener("touchstart", onStart);
      list.removeEventListener("touchmove", onMove);
      list.removeEventListener("touchend", onEnd);
      list.removeEventListener("touchcancel", onEnd);
      if (g) window.clearTimeout(g.timer);
    };
  }, []);

  // The tap that ends a long press or a pull must not also open a photo or follow a quote.
  const pressClick = (e: React.MouseEvent) => {
    if (performance.now() < suppress.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // The list is handed the same two functions for good (they call the newest version), so it is not
  // drawn again for what does not concern it.
  const latest = useRef({ deliver, dropUnsent });
  useLayoutEffect(() => { latest.current = { deliver, dropUnsent }; });
  const retryUnsent = useCallback((m: Message) => { haptic("light"); void latest.current.deliver(m); }, []);
  const forgetUnsent = useCallback((m: Message) => { void latest.current.dropUnsent(m); }, []);
  return (
    <>
      {/* The list runs the full height, under the floating header and message box (Liquid Glass):
          its padding keeps the first and last messages clear of them. It never scrolls sideways. */}
      <div ref={log} data-chat-log onClickCapture={pressClick} className="chat-log relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 sm:px-4" role="log" aria-live="polite">
        <span ref={hintRef} aria-hidden="true" className="reply-hint pointer-events-none absolute left-0 top-0 z-10 flex h-8 w-8 items-center justify-center rounded-full glass glass-clear text-green-deep opacity-0">
          <I.reply className="h-4 w-4" />
        </span>
        <span ref={burstRef} aria-hidden="true" className="heart-burst pointer-events-none absolute z-10 h-11 w-11 text-[40px] leading-[44px]">❤️</span>
        {messages.length === 0 && <p className="py-10 text-center text-[15px] text-muted">{t.messages.noMessages}</p>}
        <MessageList
          messages={messages} viewerId={viewerId} lang={lang} timeZone={timeZone} isGroup={isGroup} byId={byId} handles={handles}
          reactions={reactions} unsent={unsent} firstUnread={firstUnread} touch={touch} urls={urls} tickOf={tickOf}
          onMenu={setMenuFor} onDetails={setDetailsFor} onView={setViewing} onLoaded={onMediaLoaded} onRetry={retryUnsent} onDrop={forgetUnsent}
        />
        {typingNow.length > 0 && (
          <TypingBubble
            names={isGroup ? typingNow.map(([id]) => byId.get(id)?.display_name ?? "").filter(Boolean) : []}
            voice={typingNow.every(([, v]) => v.kind === "voice")}
            lang={lang}
          />
        )}
      </div>
      {/* Away from the newest message: one tap goes back to it, and says how many arrived meanwhile. */}
      {!atBottom && (
        <div className="chat-jump pointer-events-none absolute right-3 z-40 h-0">
          <button
            type="button"
            aria-label={t.messages.jumpLatest}
            onClick={() => { haptic("light"); setBehind(0); toBottom(); }}
            className="pointer-events-auto absolute bottom-0 right-0 flex min-h-[38px] items-center gap-1.5 glass-thick rounded-full px-3 text-[13px] font-bold text-ink transition active:scale-90"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14" /><path d="m6 13 6 6 6-6" /></svg>
            {behind > 0 && <span className="min-w-[18px] rounded-full bg-green px-1 text-center text-[12px] text-white">{behind > 99 ? "99+" : behind}</span>}
          </button>
        </div>
      )}
      {/* On a fresh load the server's HTML is painted before React runs: put it on the latest message now. */}
      <script dangerouslySetInnerHTML={{ __html: "(function(){var l=document.querySelector('[data-chat-log]');if(l)l.scrollTop=l.scrollHeight})()" }} />
      {/* The dock: attachments tray, attach sheet and the message pill, frosted above the list. */}
      {/* The dock floats over the end of the list: the conversation stays visible through the glass. */}
      <div className="chat-composer pointer-events-none absolute inset-x-0 bottom-0 z-30 px-3 pt-3 [&>*]:pointer-events-auto">
        {error && <p role="alert" className="glass-thick mb-2 w-fit max-w-full rounded-2xl px-3 py-1.5 text-[13px] font-medium text-orange">{error}</p>}

        {drafts.length > 0 && !recording && !editing && (
          <ul className="-mx-3 mb-2 flex gap-2 overflow-x-auto px-3 pb-1" aria-label={t.messages.attach}>
            {drafts.map((d) => (
              <li key={d.key} className="relative h-[72px] w-[72px] flex-none overflow-hidden rounded-2xl bg-paper ring-1 ring-line">
                {d.kind === "image" ? (
                  <img src={d.preview} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-center text-muted">
                    <I.file className="h-6 w-6" />
                    <span className="line-clamp-2 break-all text-[10px] leading-tight">{d.name}</span>
                  </div>
                )}
                {d.status === "uploading" && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/35" aria-label={t.messages.uploading}>
                    <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  </div>
                )}
                {d.status === "error" && (
                  <button type="button" onClick={() => retry(d.key)} className="absolute inset-0 flex items-center justify-center bg-black/60 text-[11px] font-semibold text-white">
                    {t.messages.retry}
                  </button>
                )}
                <button type="button" aria-label={`${t.messages.remove} ${d.name}`} onClick={() => removeDraft(d.key)} className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur before:absolute before:-inset-[10px] before:content-['']">
                  <I.x className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <Sheet open={menu && !recording} onClose={() => setMenu(false)} label={t.messages.attach}>
          <div className={`grid ${nativeMedia && touch ? "grid-cols-4" : "grid-cols-3"} gap-2 px-3 pb-2 pt-1`} role="menu">
            {[
              { icon: <I.image className="h-6 w-6" />, label: t.messages.library, on: () => void pickPhotos(false), show: true },
              { icon: <span className="text-[13px] font-black tracking-tight">HD</span>, label: t.messages.libraryHd, on: () => void pickPhotos(true), show: nativeMedia },
              { icon: <I.camera className="h-6 w-6" />, label: t.messages.camera, on: () => cameraRef.current?.click(), show: touch },
              { icon: <I.file className="h-6 w-6" />, label: t.messages.file, on: () => fileRef.current?.click(), show: true },
            ].filter((x) => x.show).map((x) => (
              // The sheet gets out of the way first: the system picker opens over the chat, not over it.
              <button key={x.label} type="button" role="menuitem" onClick={() => { setMenu(false); window.setTimeout(x.on, 10); }} className="flex min-h-[88px] flex-col items-center justify-center gap-1.5 rounded-2xl bg-paper px-2 py-3 text-[13px] font-semibold text-ink ring-1 ring-line/60 transition active:scale-95">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-green-soft text-green-deep">{x.icon}</span>
                {x.label}
              </button>
            ))}
          </div>
        </Sheet>

        {replyTo && !recording && !editing && (
          <Quote message={replyTo} people={byId} viewerId={viewerId} lang={lang} tone="composer" onCancel={() => setReplyTo(null)} />
        )}

        {/* Correcting a message already sent: what it said, and a cross to leave it as it was. */}
        {editing && !recording && (
          <div className="glass-thick mb-2 flex items-center gap-2 rounded-2xl px-2.5 py-2">
            <span aria-hidden="true" className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-green-soft text-green-deep">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-1 text-[12.5px] font-bold text-green-deep">{t.messages.editing}</span>
              <span className="line-clamp-1 text-[13px] text-muted [overflow-wrap:anywhere]">{editing.text}</span>
            </span>
            <button
              type="button"
              aria-label={t.messages.cancelEdit}
              onPointerDown={(e) => e.preventDefault()}
              onClick={stopEdit}
              className="relative flex h-8 w-8 flex-none items-center justify-center rounded-full text-muted before:absolute before:-inset-1 before:content-[''] hover:bg-line/60 active:scale-90"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>
        )}

        {panel && !recording && (
          <ComposerPanel lang={lang} tab={panel} setTab={setPanel} gifs={gifs} onEmoji={insertEmoji} onSticker={(id) => sendSpecial({ type: "sticker", id })} onGif={(g: DmGif) => { sendSpecial(g); setPanel(null); }} />
        )}

        <input ref={libraryRef} type="file" accept="image/*" multiple hidden onChange={(e) => { void addFiles(e.target.files, true); e.target.value = ""; }} />
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void addFiles(e.target.files, true); e.target.value = ""; }} />
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
        {reviewing && (
          <PhotoReview
            files={reviewing}
            lang={lang}
            max={Math.max(1, DM_MAX_FILES - drafts.length)}
            onCancel={() => setReviewing(null)}
            caption={text}
            onCaption={setText}
            onDone={(out) => {
              setReviewing(null);
              sendWhenUp.current = true;
              void addFiles(out);
            }}
          />
        )}

        {/* Mentioning someone in a group: the members matching what follows "@", one tap to put them in. */}
        {mayWrite && mentionable.length > 0 && !recording && (
          <ul role="listbox" aria-label={g.mentionHint} className="glass-thick glass-float mb-2 max-h-[232px] overflow-y-auto rounded-2xl py-1">
            {mentionable.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected="false"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const el = areaRef.current;
                    const caret = el?.selectionStart ?? text.length;
                    const before = text.slice(0, caret).replace(/@([A-Za-z0-9_\u00C0-\u017F]{0,30})$/, `@${p.handle} `);
                    const next = before + text.slice(caret);
                    setText(next);
                    setMentionQ(null);
                    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(before.length, before.length); });
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 px-3 py-1.5 text-left active:bg-line/40"
                >
                  <Avatar src={p.avatar_url} name={p.display_name} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14.5px] font-semibold">{p.display_name}</span>
                    <span className="block truncate text-[12.5px] text-muted">@{p.handle}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {!mayWrite ? (
          <p className="glass-thick mb-1 rounded-2xl px-4 py-3 text-center text-[14px] font-medium text-muted">{closedNote}</p>
        ) : (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          {recording ? (
            <VoicePanel voice={voice} lang={lang} onCancel={() => { voice.cancel(); signal("stop"); }} onSend={async () => void sendVoice(await voice.stop())} />
          ) : (
            // One pill, like X: attach on the left, the text, then the mic, or send once there is something to send.
            <div className="chat-field glass glass-float flex min-h-[46px] min-w-0 flex-1 items-end rounded-[24px] pl-1 pr-1 transition-shadow focus-within:ring-2 focus-within:ring-green/35">
              <button
                type="button"
                aria-label={menu ? t.messages.attachClose : t.messages.attach}
                aria-expanded={menu}
                disabled={drafts.length >= DM_MAX_FILES || Boolean(editing)}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => { setPanel(null); setMenu((x) => !x); }}
                className={`relative mb-[5px] flex h-9 w-9 flex-none items-center justify-center rounded-full transition before:absolute before:-inset-1 before:content-[''] ${menu ? "bg-green text-white" : "text-green-deep hover:bg-green-soft"} disabled:opacity-40`}
              >
                <I.plus className={`h-[22px] w-[22px] transition-transform duration-200 ${menu ? "rotate-45" : ""}`} />
              </button>
              <label className="sr-only" htmlFor="msg">{t.messages.placeholder}</label>
              <textarea
                id="msg"
                ref={areaRef}
                rows={1}
                value={text}
                maxLength={4000}
                onChange={(e) => {
                  setText(e.target.value);
                  // "@" then letters, just before the caret, in a group: offer its members.
                  if (isGroup) {
                    const before = e.target.value.slice(0, e.target.selectionStart ?? e.target.value.length);
                    const m = /(?:^|\s)@([A-Za-z0-9_\u00C0-\u017F]{0,30})$/.exec(before);
                    setMentionQ(m ? m[1] : null);
                  }
                  // Grow with the text up to six lines, then scroll inside.
                  e.target.style.height = "auto";
                  e.target.style.height = Math.min(e.target.scrollHeight, 148) + "px";
                  if (e.target.value.trim()) signal("text");
                  else signal("stop");
                }}
                onFocus={() => { setMenu(false); if (touch) setPanel(null); }}
                onBlur={() => !text.trim() && signal("stop")}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && editing) {
                    e.preventDefault();
                    stopEdit();
                    return;
                  }
                  if (e.key === "Enter" && !e.shiftKey && !window.matchMedia("(pointer: coarse)").matches) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={t.messages.placeholder}
                className="max-h-[148px] min-h-[44px] min-w-0 flex-1 resize-none bg-transparent px-2 py-[11px] text-[16px] leading-[22px] text-ink placeholder:text-muted focus:outline-none"
              />
              <button
                type="button"
                aria-label={panel ? t.messages.emojiClose : t.messages.emojiOpen}
                aria-expanded={Boolean(panel)}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  setMenu(false);
                  if (panel) {
                    setPanel(null);
                    if (touch) areaRef.current?.focus();
                  } else {
                    // On a phone the panel takes the keyboard's place, like WhatsApp.
                    if (touch) areaRef.current?.blur();
                    setPanel("emoji");
                  }
                }}
                className={`relative mb-[5px] flex h-9 w-9 flex-none items-center justify-center rounded-full transition before:absolute before:-inset-1 before:content-[''] active:scale-90 ${panel ? "bg-green-soft text-green-deep" : "text-muted hover:bg-green-soft hover:text-green-deep"}`}
              >
                {panel && touch ? <KeyboardIcon /> : <I.smile className="h-[22px] w-[22px]" />}
              </button>
              {canVoice && !editing && !text.trim() && !drafts.length ? (
                <button type="button" aria-label={t.messages.record} onPointerDown={(e) => e.preventDefault()} onClick={startVoice} className="relative mb-[5px] flex h-9 w-9 flex-none items-center justify-center rounded-full text-green-deep transition before:absolute before:-inset-1 before:content-[''] hover:bg-green-soft active:scale-90">
                  <I.mic className="h-[22px] w-[22px]" />
                </button>
              ) : (
                <button type="submit" aria-label={editing ? t.messages.saveEdit : t.messages.send} onPointerDown={(e) => e.preventDefault()} disabled={!canSend} className="send-pop relative mb-[5px] flex h-9 w-9 flex-none items-center justify-center rounded-full bg-green text-white shadow-sm transition before:absolute before:-inset-1 before:content-[''] active:scale-90 disabled:bg-green/40">
                  {editing ? (
                    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                  ) : uploading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <I.send className="h-[18px] w-[18px] -translate-x-px translate-y-px" />}
                </button>
              )}
            </div>
          )}
        </form>
        )}
      </div>

      {menuFor && (() => {
        const msg = messages.find((x) => x.id === menuFor);
        const theirs = Boolean(msg && msg.sender_id !== viewerId && !msg.id.startsWith("tmp-"));
        const mineMsg = Boolean(msg && msg.sender_id === viewerId && !msg.id.startsWith("tmp-"));
        const sender = msg ? byId.get(msg.sender_id) : undefined;
        return (
          <ReactionMenu
            messageId={menuFor}
            mine={msg?.sender_id === viewerId}
            current={reactions.find((r) => r.message_id === menuFor && r.user_id === viewerId)?.emoji ?? null}
            text={msg?.text ?? ""}
            lang={lang}
            onPick={(e) => void react(menuFor, e)}
            onClose={() => setMenuFor(null)}
            onReply={msg && !msg.id.startsWith("tmp-") ? () => startReply(msg) : undefined}
            onForward={msg && !msg.id.startsWith("tmp-") ? () => setForwardFor(msg.id) : undefined}
            onInfo={msg && mineMsg && others.length > 0 ? () => setInfoFor(msg) : undefined}
            onEdit={msg && mineMsg && msg.text && Date.now() - Date.parse(msg.created_at) < EDIT_WINDOW ? () => startEdit(msg) : undefined}
            onDelete={msg && !msg.id.startsWith("tmp-") ? () => setDeleting(msg) : undefined}
            onReport={theirs ? () => setReportFor(menuFor) : undefined}
            onBlock={
              theirs && !isGroup && sender
                ? () => {
                    void (async () => {
                      const ok = await ask({
                        title: lang === "fr" ? `Bloquer @${sender.handle} ?` : `Block @${sender.handle}?`,
                        body: lang === "fr" ? "Ce compte ne pourra plus vous écrire." : "They will no longer be able to message you.",
                        confirm: t.profile.block,
                        cancel: t.common.cancel,
                        danger: true,
                      });
                      if (!ok) return;
                      start(async () => {
                        const r = await toggleBlock(sender.id, true);
                        // Leaving the conversation as if it worked would hide that they can still write.
                        if (!r.ok) return toast({ text: lang === "fr" ? "Le blocage n'a pas marché. Réessayez." : "Blocking didn't work. Try again.", error: true });
                        router.push("/messages");
                      });
                    })();
                  }
                : undefined
            }
          />
        );
      })()}
      {/* Your own message: gone for everyone, or only from your screens. Someone else's: only yours. */}
      <ActionSheet
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={t.messages.deleteTitle}
        cancel={t.common.cancel}
        actions={
          !deleting
            ? []
            : deleting.sender_id === viewerId
              ? [
                  { label: t.messages.deleteAll, hint: t.messages.deleteAllHint, danger: true, onSelect: () => void removeMessage(deleting, true) },
                  { label: t.messages.deleteMine, hint: t.messages.deleteMineHint, onSelect: () => void removeMessage(deleting, false) },
                ]
              : [{ label: t.messages.deleteMine, hint: t.messages.deleteMineHint, danger: true, onSelect: () => void removeMessage(deleting, false) }]
        }
      />
      {forwardFor && <ForwardSheet messageId={forwardFor} conversationId={conversationId} lang={lang} onClose={() => setForwardFor(null)} />}
      {infoFor && (
        <MessageInfo
          at={infoFor.created_at}
          people={members.filter((m) => m.id !== viewerId)}
          reads={reads}
          delivered={delivered}
          receipts={receipts}
          lang={lang}
          onClose={() => setInfoFor(null)}
        />
      )}
      {reportFor && <ReportDialog messageId={reportFor} t={t} onClose={() => setReportFor(null)} />}
      {detailsFor && (
        <ReactionDetails
          items={reactions.filter((r) => r.message_id === detailsFor)}
          viewerId={viewerId}
          people={byId}
          lang={lang}
          onRemove={() => void react(detailsFor, null)}
          onClose={() => setDetailsFor(null)}
        />
      )}
      {viewing && (() => {
        const shown = viewing.items.filter((a) => urls[a.path]);
        const at = Math.max(0, shown.findIndex((a) => a.path === viewing.at.path));
        if (!shown.length) return null;
        return (
          <PhotoViewer
            images={shown.map((a) => ({ url: urls[a.path], alt: a.name, light: a.preview ? urls[copyPath(a.path)] : null }))}
            index={at}
            lang={lang}
            onClose={() => setViewing(null)}
            onShow={(i) => prepareSave(urls[shown[i].path], shown[i].name)}
            onSave={(i) => void savePhoto(urls[shown[i].path], shown[i].name, lang).then((r) => {
              if (r === "saved") haptic("success");
              else if (r === "denied") setError(lang === "fr" ? "Autorisez POLITIQUE à ajouter des photos (Réglages du téléphone), puis réessayez." : "Allow POLITIQUE to add photos (phone Settings), then try again.");
              else if (r === "failed") setError(t.common.error);
            })}
            saveLabel={t.messages.download}
          />
        );
      })()}
    </>
  );
}
