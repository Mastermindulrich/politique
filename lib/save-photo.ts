/**
 * Saving a photo from a conversation.
 *
 * On an iPhone or iPad (in the app as on the website) the phone's own share sheet opens with the
 * photo itself, so "Save Image", "Save to Files", AirDrop and the other apps are all there, as in
 * any other app. A link to the file opened the in-app browser on a download page instead.
 * Elsewhere the photo is downloaded as a file.
 *
 * iOS only opens the sheet straight from a tap, so the photo is fetched ahead, as soon as it is
 * shown full screen (prepareSave), and is ready the moment the button is pressed.
 *
 * In the apps (builds with the PolitiqueMedia plugin) the photo goes straight into the Photos
 * library / gallery, in one tap, as in WhatsApp (lib/native-media.ts saveNative).
 */
import { saveNative } from "./native-media";

const ready = new Map<string, Promise<File | null>>();

function nameFor(name: string | undefined, type: string) {
  const ext = type.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
  const base = (name || "photo").replace(/[\\/:*?"<>|]+/g, "_");
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}.${ext}`;
}

/** Fetch the photo into memory ahead of a tap on "save". Safe to call again. */
export function prepareSave(url: string | undefined, name?: string): Promise<File | null> {
  if (!url) return Promise.resolve(null);
  let p = ready.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => (b ? new File([b], nameFor(name, b.type || "image/jpeg"), { type: b.type || "image/jpeg" }) : null))
      .catch(() => null);
    ready.set(url, p);
    // Kept for a while only: these are full-size photos.
    if (ready.size > 12) ready.delete(ready.keys().next().value as string);
  }
  return p;
}

function isApple() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function download(file: File) {
  const href = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = href;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

/** "shared": the sheet opened (saved or not, that is the member's choice). */
export async function savePhoto(url: string | undefined, name: string | undefined, _lang: "fr" | "en"): Promise<"saved" | "denied" | "shared" | "downloaded" | "cancelled" | "failed"> {
  if (url) {
    const native = await saveNative(url, { name });
    if (native === "saved" || native === "denied") return native;
    // null (no app here) or a failed download: the page's own way below.
  }
  const file = await prepareSave(url, name);
  if (!file) {
    if (url) window.open(url, "_blank", "noopener");
    return url ? "downloaded" : "failed";
  }
  const data = { files: [file] };
  if (isApple() && typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare(data))) {
    try {
      await navigator.share(data);
      return "shared";
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return "cancelled";
      // Too long after the tap, or refused: fall through to a plain download.
    }
  }
  download(file);
  return "downloaded";
}
