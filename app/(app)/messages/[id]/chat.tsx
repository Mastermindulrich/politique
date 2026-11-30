"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { NameBadge } from "@/app/components/ui/badge";
import { I } from "@/app/components/ui/icons";
import { markConversationRead, sendMessage } from "@/lib/actions";
import { DM_MAX_FILES, DM_URL_TTL, attachmentsOf, isVideo } from "@/lib/dm-media";
import { prepare, removeUploaded, signPaths, tooBig, upload } from "@/lib/dm-upload";
import { t as dict } from "@/lib/i18n";
import { supabaseBrowser } from "@/lib/supabase/client";
import { type VoiceNote, useVoiceRecorder, voiceSupported } from "@/lib/voice-recorder";
import { VoicePanel } from "./voice-panel";
import type { DmAttachment, FeedPost, Message } from "@/lib/types";
import { Lightbox, MessageAttachments } from "./attachments";
import { TypingBubble } from "./typing";

type Props = { conversationId: string; viewerId: string; lang: "fr" | "en"; initial: Message[]; initialUrls: Record<string, string>; members: FeedPost["author"][] };

/** An attachment waiting in the tray above the message box. */
type Draft = { key: string; preview: string; name: string; kind: DmAttachment["type"]; status: "uploading" | "done" | "error"; att?: DmAttachment; file: File };

/** How long a "typing" signal stays on screen without a new one. */
const TYPING_TTL = 4500;
const TYPING_EVERY = 2500;
type Typing = { kind: "text" | "voice"; until: number };

const samePaths = (a: unknown, b: unknown) => attachmentsOf(a).map((x) => x.path).join("|") === attachmentsOf(b).map((x) => x.path).join("|");

/** A "sending…" copy that this stored row replaces. */
const isEcho = (tmp: Message, row: Message) => tmp.id.startsWith("tmp-") && tmp.sender_id === row.sender_id && tmp.text === row.text && samePaths(tmp.media, row.media);

/**
 * Put the stored rows together with what is on screen: one copy of each message, oldest first.
 * Messages still being sent stay until their stored row arrives.
 */
function mergeMessages(current: Message[], rows: Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const m of current) byId.set(m.id, m);
  for (const r of rows) byId.set(r.id, r);
  const all = Array.from(byId.values()).filter((m) => !m.id.startsWith("tmp-") || !rows.some((r) => isEcho(m, r)));
  return all.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

export function Chat({ conversationId, viewerId, lang, initial, initialUrls, members }: Props) {
  const t = dict(lang);
  const [messages, setMessages] = useState(initial);
  const [urls, setUrls] = useState<Record<string, string>>(initialUrls);
  const urlsRef = useRef(urls);
  urlsRef.current = urls;
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [menu, setMenu] = useState(false);
  const [touch, setTouch] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<DmAttachment | null>(null);
  const [, start] = useTransition();
  const log = useRef<HTMLDivElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [typing, setTyping] = useState<Record<string, Typing>>({});
  const [canVoice, setCanVoice] = useState(false);
  const [sendingVoice, setSendingVoice] = useState(false);
  const channelRef = useRef<ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null>(null);
  const lastTyping = useRef(0);
  const byId = new Map(members.map((m) => [m.id, m]));
  const isGroup = members.length > 2;

  // The camera choice only makes sense on phones and tablets; a desktop shows the file picker anyway.
  useEffect(() => {
    setTouch(window.matchMedia("(pointer: coarse)").matches);
    setCanVoice(voiceSupported());
  }, []);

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
    setMessages((m) => mergeMessages(m, rows));
    const paths = rows.flatMap((r) => attachmentsOf(r.media).map((a) => a.path));
    if (paths.length) {
      const missing = Array.from(new Set(paths.filter((p) => !urlsRef.current[p])));
      if (missing.length) void signPaths(missing, DM_URL_TTL).then((signed) => setUrls((v) => ({ ...signed, ...v })));
    }
  }, [conversationId]);

  // Live delivery: new rows in this conversation arrive over Supabase Realtime.
  useEffect(() => {
    const supabase = supabaseBrowser();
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
      .on("postgres_changes", { event: "INSERT", schema: "politique", table: "messages", filter: `conversation_id=eq.${conversationId}` }, (payload: { new: Message }) => {
        const row = payload.new;
        setMessages((m) => (m.some((x) => x.id === row.id) ? m : mergeMessages(m, [row])));
        const missing = attachmentsOf(row.media).map((a) => a.path);
        if (missing.length) {
          void signPaths(missing, DM_URL_TTL).then((signed) => setUrls((u) => ({ ...signed, ...u })));
        }
        if (row.sender_id !== viewerId) {
          void markConversationRead(conversationId);
          setTyping((t) => {
            if (!t[row.sender_id]) return t;
            const next = { ...t };
            delete next[row.sender_id];
            return next;
          });
        }
      })
      // Each (re)connection may have missed rows: fetch them.
      .subscribe((status: string) => {
        if (status === "SUBSCRIBED") void catchUp();
      });
    channelRef.current = channel;
    return () => {
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [conversationId, viewerId, catchUp]);

  // Coming back to the conversation (the browser keeps pages for 30 s, see next.config.js) or
  // back to the app after the phone was locked: the page on screen can be older than the
  // conversation, so read the latest messages again instead of trusting it.
  useEffect(() => {
    void catchUp();
    // The kept page did not mark the conversation read on the server this time.
    void markConversationRead(conversationId);
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      void catchUp();
      void markConversationRead(conversationId);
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
  useEffect(toBottom, [messages.length, toBottom]);
  // The "…" bubble appearing keeps the bottom in view when the reader is already there.
  const typingCount = typingNow.length;
  useEffect(() => {
    const el = log.current;
    if (typingCount && el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [typingCount]);

  // A photo that finishes loading near the bottom keeps the newest message in view.
  const onMediaLoaded = useCallback(() => {
    const el = log.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 480) el.scrollTop = el.scrollHeight;
  }, []);

  async function addFiles(list: FileList | null) {
    setMenu(false);
    if (!list?.length) return;
    setError(null);
    const room = DM_MAX_FILES - drafts.length;
    const files = Array.from(list);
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
  const canSend = !uploading && (text.trim().length > 0 || ready.length > 0);

  async function sendVoice(note: VoiceNote | null) {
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
    setSendingVoice(true);
    setError(null);
    try {
      const ext = note.mime.includes("mp4") || note.mime.includes("aac") ? "m4a" : note.mime.includes("ogg") ? "ogg" : "webm";
      const base = await upload(conversationId, viewerId, { blob: note.blob, name: `vocal-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.${ext}`, mime: note.mime, kind: "file" });
      const att: DmAttachment = { ...base, voice: true, duration: Math.round(note.duration * 10) / 10, peaks: note.peaks };
      setUrls((u) => ({ ...u, [att.path]: URL.createObjectURL(note.blob) }));
      const tmp: Message = { id: `tmp-${Date.now()}`, conversation_id: conversationId, sender_id: viewerId, text: "", media: [att], created_at: new Date().toISOString(), deleted_at: null };
      setMessages((m) => [...m, tmp]);
      const r = await sendMessage(conversationId, "", [att]).catch(() => ({ ok: false as const, error: "network" }));
      if (!r.ok) {
        setMessages((m) => m.filter((x) => x.id !== tmp.id));
        void removeUploaded(att.path);
        setError(t.common.error);
        return;
      }
      const id = r.data!.id;
      setMessages((m) => (m.some((x) => x.id === id) ? m.filter((x) => x.id !== tmp.id) : m.map((x) => (x.id === tmp.id ? { ...x, id } : x))));
    } catch {
      setError(t.messages.uploadFailed);
    } finally {
      setSendingVoice(false);
    }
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

  function send() {
    if (!canSend) return;
    const body = text.trim();
    const media = ready.map((d) => d.att!);
    const sent = drafts;
    setError(null);
    signal("stop");
    // The sender sees their own photos at once from the local copies.
    setUrls((u) => {
      const next = { ...u };
      for (const d of ready) if (!next[d.att!.path]) next[d.att!.path] = d.preview;
      return next;
    });
    const tmp: Message = { id: `tmp-${Date.now()}`, conversation_id: conversationId, sender_id: viewerId, text: body, media, created_at: new Date().toISOString(), deleted_at: null };
    setMessages((m) => [...m, tmp]);
    setText("");
    if (areaRef.current) areaRef.current.style.height = "";
    setDrafts((d) => d.filter((x) => x.status === "error"));
    start(async () => {
      const r = await sendMessage(conversationId, body, media).catch(() => ({ ok: false as const, error: "network" }));
      if (!r.ok) {
        setError(t.common.error);
        setMessages((m) => m.filter((x) => x.id !== tmp.id));
        setText(body);
        setDrafts((d) => [...sent.filter((x) => x.status === "done"), ...d]);
        return;
      }
      const id = r.data!.id;
      setMessages((m) => (m.some((x) => x.id === id) ? m.filter((x) => x.id !== tmp.id) : m.map((x) => (x.id === tmp.id ? { ...x, id } : x))));
    });
  }

  const fmtDay = (iso: string) => new Date(iso).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long" });
  const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(lang === "fr" ? "fr-FR" : "en-GB", { hour: "2-digit", minute: "2-digit" });
  // Messages from the same person within 5 minutes form one group: tight spacing,
  // joined corners, one timestamp under the last one, like iMessage and X.
  const sameGroup = (a?: Message, b?: Message) =>
    Boolean(a && b && a.sender_id === b.sender_id && fmtDay(a.created_at) === fmtDay(b.created_at) && Math.abs(Date.parse(b.created_at) - Date.parse(a.created_at)) < 5 * 60_000);
  return (
    <>
      <div ref={log} data-chat-log className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2 sm:px-4" role="log" aria-live="polite">
        {messages.length === 0 && <p className="py-10 text-center text-[15px] text-muted">{t.messages.noMessages}</p>}
        <ul className="flex flex-col">
          {messages.map((m, i) => {
            const mine = m.sender_id === viewerId;
            const prev = messages[i - 1], next = messages[i + 1];
            const showDay = !prev || fmtDay(prev.created_at) !== fmtDay(m.created_at);
            const first = !sameGroup(prev, m);
            const last = !sameGroup(m, next);
            const atts = attachmentsOf(m.media);
            const pending = m.id.startsWith("tmp-");
            // Corner on the sender's side: round at the top of a group, flat in the middle, tail at the end.
            const corner = mine
              ? `${first ? "" : "rounded-tr-lg"} ${last ? "rounded-br-md" : "rounded-br-lg"}`
              : `${first ? "" : "rounded-tl-lg"} ${last ? "rounded-bl-md" : "rounded-bl-lg"}`;
            return (
              <li key={m.id} className={`flex flex-col ${showDay ? "" : first ? "mt-3" : "mt-0.5"}`}>
                {showDay && (
                  <span className="my-4 self-center rounded-full bg-paper px-3 py-1 text-[12px] font-semibold text-muted">{fmtDay(m.created_at)}</span>
                )}
                <div className={`flex max-w-[78%] flex-col gap-0.5 ${mine ? "items-end self-end" : "items-start self-start"} ${pending ? "opacity-60" : ""}`}>
                  {isGroup && !mine && first && byId.get(m.sender_id) && <span className="mb-0.5 ml-3 inline-flex items-center gap-1 text-[12px] font-medium text-muted">{byId.get(m.sender_id)!.display_name}<NameBadge p={byId.get(m.sender_id)!} size={12} lang={lang} /></span>}
                  {atts.length > 0 && <MessageAttachments items={atts} urls={urls} mine={mine} lang={lang} onOpen={setViewing} onLoaded={onMediaLoaded} />}
                  {m.text && (
                    <p className={`whitespace-pre-wrap break-words rounded-[22px] px-4 py-2 text-[15.5px] leading-[1.35] ${corner} ${mine ? "bg-green text-white shadow-[0_1px_1px_rgba(0,0,0,0.06)]" : "bg-paper text-ink"}`}>{m.text}</p>
                  )}
                  {last && (
                    <span className={`mt-0.5 px-1 text-[11px] text-muted ${mine ? "text-right" : ""}`}>
                      {pending ? t.messages.sending : fmtTime(m.created_at)}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {typingNow.length > 0 && (
          <TypingBubble
            names={isGroup ? typingNow.map(([id]) => byId.get(id)?.display_name ?? "").filter(Boolean) : []}
            voice={typingNow.every(([, v]) => v.kind === "voice")}
            lang={lang}
          />
        )}
      </div>
      {/* The dock: attachments tray, attach sheet and the message pill, frosted above the list. */}
      <div className="chat-composer flex-none border-t border-line/70 bg-bg/90 px-3 pt-2 backdrop-blur-xl supports-[backdrop-filter]:bg-bg/75">
        {error && <p role="alert" className="mb-2 px-1 text-[13px] font-medium text-orange">{error}</p>}

        {drafts.length > 0 && !recording && (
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
                <button type="button" aria-label={`${t.messages.remove} ${d.name}`} onClick={() => removeDraft(d.key)} className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur">
                  <I.x className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {menu && !recording && (
          <div className="dock-sheet mb-2 grid grid-cols-3 gap-2" role="menu">
            {[
              { icon: <I.image className="h-6 w-6" />, label: t.messages.library, on: () => libraryRef.current?.click(), show: true },
              { icon: <I.camera className="h-6 w-6" />, label: t.messages.camera, on: () => cameraRef.current?.click(), show: touch },
              { icon: <I.file className="h-6 w-6" />, label: t.messages.file, on: () => fileRef.current?.click(), show: true },
            ].filter((x) => x.show).map((x) => (
              <button key={x.label} type="button" role="menuitem" onClick={x.on} className="flex flex-col items-center gap-1.5 rounded-2xl bg-paper px-2 py-3 text-[13px] font-semibold text-ink ring-1 ring-line/60 transition active:scale-95">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-green-soft text-green-deep">{x.icon}</span>
                {x.label}
              </button>
            ))}
          </div>
        )}

        <input ref={libraryRef} type="file" accept="image/*" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />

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
            <div className="flex min-h-[46px] min-w-0 flex-1 items-end rounded-[24px] border border-line bg-paper pl-1 pr-1 transition-colors focus-within:border-green/60 focus-within:bg-bg">
              <button
                type="button"
                aria-label={menu ? t.messages.attachClose : t.messages.attach}
                aria-expanded={menu}
                disabled={drafts.length >= DM_MAX_FILES}
                onClick={() => setMenu((x) => !x)}
                className={`mb-[5px] flex h-9 w-9 flex-none items-center justify-center rounded-full transition ${menu ? "bg-green text-white" : "text-green-deep hover:bg-green-soft"} disabled:opacity-40`}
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
                  // Grow with the text up to six lines, then scroll inside.
                  e.target.style.height = "auto";
                  e.target.style.height = Math.min(e.target.scrollHeight, 148) + "px";
                  if (e.target.value.trim()) signal("text");
                  else signal("stop");
                }}
                onFocus={() => setMenu(false)}
                onBlur={() => !text.trim() && signal("stop")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !window.matchMedia("(pointer: coarse)").matches) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={t.messages.placeholder}
                className="max-h-[148px] min-h-[44px] min-w-0 flex-1 resize-none bg-transparent px-2 py-[11px] text-[16px] leading-[22px] text-ink placeholder:text-muted focus:outline-none"
              />
              {canVoice && !text.trim() && !drafts.length ? (
                <button type="button" aria-label={t.messages.record} onClick={startVoice} disabled={sendingVoice} className="mb-[5px] flex h-9 w-9 flex-none items-center justify-center rounded-full text-green-deep transition hover:bg-green-soft active:scale-90">
                  {sendingVoice ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-green/30 border-t-green" /> : <I.mic className="h-[22px] w-[22px]" />}
                </button>
              ) : (
                <button type="submit" aria-label={t.messages.send} disabled={!canSend} className="send-pop mb-[5px] flex h-9 w-9 flex-none items-center justify-center rounded-full bg-green text-white shadow-sm transition active:scale-90 disabled:bg-green/40">
                  {uploading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : <I.send className="h-[18px] w-[18px] -translate-x-px translate-y-px" />}
                </button>
              )}
            </div>
          )}
        </form>
      </div>

      {viewing && urls[viewing.path] && <Lightbox a={viewing} url={urls[viewing.path]} lang={lang} onClose={() => setViewing(null)} />}
    </>
  );
}
