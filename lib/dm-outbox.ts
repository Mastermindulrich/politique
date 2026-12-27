"use client";

/**
 * Messages on their way out, kept on this phone until the server has them (WhatsApp's and Signal's
 * outbox). A message is written here before it is sent and taken out once the server answers, so
 * leaving the conversation, closing the app or an empty battery loses neither the words nor the
 * voice note: they go out by themselves when the network is back, from any screen
 * (app/components/shell/outbox-sender.tsx), or wait in their conversation under "Not sent".
 *
 * Every try carries the message's own key (lib/send-key.ts): a try whose answer was lost and the
 * next one are the same message for the server, so nobody receives it twice.
 */
import { sendMessage } from "./actions";
import { upload } from "./dm-upload";
import { measurePeaks } from "./voice-peaks";
import type { DmAttachment, DmMedia, Message } from "./types";

/** A voice note's sound, until it is on the server. Bytes, not a Blob: iPhone has lost stored Blobs. */
export type KeptSound = { bytes: ArrayBuffer; mime: string; name: string };
export type Kept = {
  /** "tmp-" + the message's key. */
  id: string;
  viewer: string;
  conversation: string;
  message: Message;
  sound?: KeptSound;
  at: number;
  /** The server said no (blocked, removed from the group): only the member's own tap tries again. */
  refused?: boolean;
};
/** `id` is null when another tab had already sent it. */
export type Outcome = { ok: true; id: string | null } | { ok: false; error: string };

/** Erased when the member signs out (lib/sign-out.ts): the phone may be someone else's next. */
const DB = "pq-outbox";
const STORE = "messages";
const KEEP_MS = 30 * 24 * 3600 * 1000;
/** Older than this, a message waits for a tap: "on my way" sent by itself two days later misleads. */
const ALONE_MS = 24 * 3600 * 1000;

/** What this page knows, also when the phone refuses storage (private browsing, full disk). */
const here = new Map<string, Kept>();
const onDisk = new Set<string>();
let database: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  return (database ??= new Promise<IDBDatabase | null>((ok) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
      r.onsuccess = () => {
        // iPhone closes the database of a page left in the background: open it again next time.
        r.result.onclose = () => { database = null; };
        r.result.onversionchange = () => { r.result.close(); database = null; };
        ok(r.result);
      };
      r.onerror = () => ok(null);
      r.onblocked = () => ok(null);
    } catch {
      ok(null);
    }
  }));
}

/** Runs one storage step; false when the phone could not do it. Never throws. */
async function step<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<{ value: T } | null> {
  for (let i = 0; i < 2; i++) {
    const db = await open();
    if (!db) return null;
    try {
      return await new Promise((ok, no) => {
        const tx = db.transaction(STORE, mode);
        const r = run(tx.objectStore(STORE));
        tx.oncomplete = () => ok({ value: r.result });
        tx.onerror = tx.onabort = () => no(tx.error);
      });
    } catch {
      database = null; // closed under us: once more with a new connection
    }
  }
  return null;
}

export async function keep(k: Kept): Promise<void> {
  here.set(k.id, k);
  if (!(await step("readwrite", (s) => s.put(k)))) return;
  // Let go while it was being written.
  if (here.has(k.id)) onDisk.add(k.id);
  else await step("readwrite", (s) => s.delete(k.id));
}

export async function letGo(id: string): Promise<void> {
  here.delete(id);
  onDisk.delete(id);
  await step("readwrite", (s) => s.delete(id));
}

/** Whether this message would survive the page being closed. */
export const isKept = (id: string) => onDisk.has(id);

/** What has not left yet for this account (in one conversation, or everywhere), oldest first. */
export async function waiting(viewer: string, conversation?: string): Promise<Kept[]> {
  const disk = (await step("readonly", (s) => s.getAll() as IDBRequest<Kept[]>))?.value ?? [];
  const all = new Map(disk.map((k) => [k.id, k]));
  for (const k of disk) {
    if (Date.now() - k.at > KEEP_MS) { all.delete(k.id); void letGo(k.id); }
    else onDisk.add(k.id);
  }
  for (const [id, k] of here) all.set(id, k);
  return [...all.values()]
    .filter((k) => k.viewer === viewer && (!conversation || k.conversation === conversation))
    .sort((a, b) => a.at - b.at);
}

/** Whether it may leave without being asked. */
export const leavesAlone = (k: Kept) => !k.refused && Date.now() - k.at < ALONE_MS;

/** The conversations open on this page send their own. */
export const openChats = new Set<string>();

/** The voice note of a message is up: its bubble takes the stored file (detail: { id, media }). */
export const UPLOADED = "dm-outbox-uploaded";

const leaving = new Map<string, Promise<Outcome>>();

/** Sends a kept message. Two askers at once (a tap, the network coming back) share one try. */
export function sendKept(k: Kept): Promise<Outcome> {
  const going = leaving.get(k.id);
  if (going) return going;
  const run = alone(k.id, () => attempt(k)).finally(() => leaving.delete(k.id));
  leaving.set(k.id, run);
  return run;
}

/** One tab at a time for the same message, where the browser can say so. */
function alone<T>(id: string, run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks ? (locks.request(`outbox-${id}`, run) as Promise<T>) : run();
}

async function attempt(asked: Kept): Promise<Outcome> {
  // As it is now: another tab may have put the sound up, or sent it, since this one read it.
  let k = here.get(asked.id) ?? asked;
  if (!here.has(asked.id) && onDisk.has(asked.id)) {
    const now = await step("readonly", (s) => s.get(asked.id) as IDBRequest<Kept | undefined>);
    if (now && !now.value) return { ok: true, id: null };
    if (now?.value) k = now.value;
  }
  k = { ...k, refused: false };
  const stored = keep(k);
  try {
    if (k.sound) {
      const { bytes, mime, name } = k.sound;
      const blob = new Blob([bytes], { type: mime });
      const local = (k.message.media as DmAttachment[])[0];
      // The bars come from the recorded sound itself, read while it goes up (lib/voice-peaks.ts).
      const [file, peaks] = await Promise.all([upload(k.conversation, k.viewer, { blob, name, mime, kind: "file" }), measurePeaks(blob).catch(() => null)]);
      const media: DmMedia[] = [{ ...local, ...file, peaks: peaks ?? local.peaks }];
      // Up once: a later try only sends the message.
      k = { ...k, message: { ...k.message, media }, sound: undefined };
      await stored;
      if (here.has(k.id)) await keep(k);
      window.dispatchEvent(new CustomEvent(UPLOADED, { detail: { id: k.id, from: local.path, media } }));
    }
    const m = k.message;
    const r = await sendMessage(k.conversation, m.text, (m.media ?? []) as DmMedia[], m.reply_to ?? null, m.mentions ?? [], sendKeyOf(m));
    await stored;
    if (r.ok) {
      await letGo(k.id);
      return { ok: true, id: r.data!.id };
    }
    // Refused, not lost on the way: it no longer leaves by itself.
    if (here.has(k.id)) await keep({ ...k, refused: true });
    return { ok: false, error: r.error ?? "error" };
  } catch {
    return { ok: false, error: "network" };
  }
}

/** What tells the server that a second try is the same message. */
const sendKeyOf = (m: Message) => m.id.slice("tmp-".length);
