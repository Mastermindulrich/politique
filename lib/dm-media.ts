// Shared helpers for photos and files in direct messages (no videos, by choice: 2026-11-14).
// Safe to import from server and client code.
import type { DmAttachment, DmGif, DmSticker } from "./types";
import { stickerEmoji } from "./stickers";
import { copyPath } from "./display-copy";

export const DM_BUCKET = "politique-dm";
export const DM_MAX_FILES = 10;
export const DM_MAX_BYTES = 50 * 1024 * 1024;
/** Signed URLs stay valid for six hours; a conversation left open longer re-signs on reload. */
export const DM_URL_TTL = 6 * 60 * 60;

/** Types the private bucket accepts as is (see migration 0006). Anything else goes up as octet-stream. */
const KNOWN_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif",
  "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm", "audio/x-m4a",
  "application/pdf", "text/plain", "text/csv", "application/rtf", "application/zip",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text", "application/vnd.oasis.opendocument.spreadsheet",
]);

export function storageType(mime: string) {
  return KNOWN_TYPES.has(mime) ? mime : "application/octet-stream";
}

/** Browsers can show these inline; HEIC and the rest are sent as a file card. */
export function kindOf(mime: string): DmAttachment["type"] {
  return /^image\/(jpeg|png|webp|gif)$/.test(mime) ? "image" : "file";
}

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|3gp|3g2|avi|mkv|wmv|flv|mpe?g|ts)$/i;
/** Videos are not accepted in direct messages, not even as a file. */
export function isVideo(mime: string, name: string) {
  return mime.startsWith("video/") || VIDEO_EXT.test(name);
}

export function isDmAttachment(x: unknown): x is DmAttachment {
  return Boolean(x && typeof x === "object" && typeof (x as DmAttachment).path === "string" && ["image", "file"].includes((x as DmAttachment).type));
}

export function attachmentsOf(media: unknown): DmAttachment[] {
  return Array.isArray(media) ? media.filter(isDmAttachment) : [];
}

/** Storage paths to sign for these messages' attachments: each file and, for photos, its light copy. */
export function pathsToSign(media: unknown): string[] {
  return attachmentsOf(media).flatMap((a) => (a.preview ? [a.path, copyPath(a.path)] : [a.path]));
}

/** The link to show in the bubble: the light copy when there is one, else the file itself. */
export function bubbleUrl(a: DmAttachment, urls: Record<string, string>): string | undefined {
  return (a.preview ? urls[copyPath(a.path)] : undefined) ?? urls[a.path];
}

/** The sticker a message carries, if it is a sticker message. */
export function stickerOf(media: unknown): DmSticker | null {
  const m = Array.isArray(media) && media.length === 1 ? (media[0] as DmSticker) : null;
  return m && m.type === "sticker" && typeof m.id === "string" ? m : null;
}

/** The GIF a message carries, if it is a GIF message. Only GIPHY addresses are trusted. */
export function gifOf(media: unknown): DmGif | null {
  const m = Array.isArray(media) && media.length === 1 ? (media[0] as DmGif) : null;
  return m && m.type === "gif" && typeof m.url === "string" && /^https:\/\/(media[0-9]?|i)\.giphy\.com\//.test(m.url) ? m : null;
}

/** A text of one to three emoji and nothing else is shown big, without a bubble. */
const LETTERS = new RegExp("[\\p{L}\\p{N}]", "u");
const PICTO = new RegExp("\\p{Extended_Pictographic}|\\p{Regional_Indicator}", "u");
export function isJumboEmoji(text: string) {
  const t = text.replace(/\s+/g, "");
  if (!t || t.length > 40 || LETTERS.test(t)) return false;
  if (typeof Intl === "undefined" || !("Segmenter" in Intl)) return false;
  const seg = Array.from(new Intl.Segmenter().segment(t));
  return seg.length <= 3 && seg.every((x) => PICTO.test(x.segment));
}

export function formatSize(bytes: number | undefined, lang: "fr" | "en") {
  if (!bytes && bytes !== 0) return "";
  const unit = lang === "fr" ? ["o", "Ko", "Mo", "Go"] : ["B", "KB", "MB", "GB"];
  let n = bytes, i = 0;
  while (n >= 1024 && i < unit.length - 1) { n /= 1024; i++; }
  const v = i === 0 ? String(n) : n.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: n < 10 ? 1 : 0 });
  return `${v} ${unit[i]}`;
}

/** 75 -> "1:15" */
export function formatDuration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "🎤 Message vocal (0:12)", "📷 Photo", "📷 3 photos", "📎 Programme.pdf": used in pushes, toasts and the conversation list. */
export function attachmentLabel(media: unknown, lang: "fr" | "en"): string {
  const sticker = stickerOf(media);
  if (sticker) return `${stickerEmoji(sticker.id) ?? "🏷️"} Sticker`;
  if (gifOf(media)) return "🎞️ GIF";
  const list = attachmentsOf(media);
  if (!list.length) return "";
  const fr = lang === "fr";
  const voice = list.find((m) => m.voice);
  if (voice && list.length === 1) return `🎤 ${fr ? "Message vocal" : "Voice message"}${voice.duration ? ` (${formatDuration(voice.duration)})` : ""}`;
  const images = list.filter((m) => m.type === "image").length;
  const files = list.length - images;
  if (!files) return images === 1 ? "📷 Photo" : `📷 ${images} photos`;
  if (!images) {
    if (files === 1) return `📎 ${list[0].name || (fr ? "Fichier" : "File")}`;
    return `📎 ${files} ${fr ? "fichiers" : "files"}`;
  }
  return `📎 ${list.length} ${fr ? "pièces jointes" : "attachments"}`;
}

/** One line for a message: its text, or what it carries when it has no text. */
export function messagePreview(text: string | null | undefined, media: unknown, lang: "fr" | "en") {
  const label = attachmentLabel(media, lang);
  const body = (text ?? "").trim();
  if (!label) return body;
  if (!body) return label;
  return `${label.split(" ")[0]} ${body}`;
}

/** Signed-URL query string that makes the browser download with the original file name. */
export function withDownload(url: string, name?: string) {
  if (!name) return url;
  return `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(name)}`;
}
