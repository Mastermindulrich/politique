// Light copies of photos for the screen (2026-12-06).
//
// Originals stay untouched and are still what the photo viewer opens and what "save" downloads.
// Next to each original we upload a small "display copy" (same file name + ".d.webp") that the
// feed, profiles, avatars and message bubbles show instead: about a tenth of the weight, which
// matters on mobile data in Côte d'Ivoire and keeps the storage egress quota low.
//
// The copy is found by its name, so no table changes. Files posted before copies existed are
// filled in once by scripts/backfill-display-copies.mjs; if a copy is ever missing, <SmartImg>
// falls back to the original by itself.

export type CopyKind = "avatar" | "banner" | "post" | "message";

/** Longest side of the display copy: sharp at 3x on the largest place each kind is shown. */
export const COPY_EDGE: Record<CopyKind, number> = { avatar: 400, banner: 1600, post: 1280, message: 800 };

export const COPY_QUALITY = 0.82;
export const COPY_SUFFIX = ".d.webp";

const SUPABASE = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
const PUBLIC_MEDIA = `${SUPABASE}/storage/v1/object/public/politique-media/`;

/** Photo formats that get a copy. GIFs keep their animation, videos and files are left alone. */
const COPYABLE = /\.(jpe?g|png|webp)$/i;

/** Storage path of the display copy of `path` (any bucket). */
export function copyPath(path: string) {
  return path + COPY_SUFFIX;
}

/** True when a file at this path or URL gets a display copy. */
export function hasCopy(pathOrUrl: string) {
  const clean = pathOrUrl.split(/[?#]/)[0];
  return COPYABLE.test(clean) && !clean.endsWith(COPY_SUFFIX);
}

/**
 * The URL to show for a photo of the public media bucket: its display copy when it has one,
 * the URL unchanged otherwise (other sites, GIFs, videos, blob: previews, older formats).
 */
export function displayUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (!SUPABASE || !url.startsWith(PUBLIC_MEDIA) || url.includes("?") || !hasCopy(url)) return url;
  return url + COPY_SUFFIX;
}

/**
 * Draws the photo at most `edge` pixels on its longest side and encodes it as WebP (JPEG where
 * the browser cannot write WebP, e.g. Safari before 17; the name stays ".d.webp" and the file
 * carries its real type). Null when the browser cannot read the photo: the caller then simply
 * uploads no copy and readers get the original.
 */
export async function makeDisplayCopy(file: Blob, kind: CopyKind): Promise<{ blob: Blob; mime: string } | null> {
  if (typeof document === "undefined" || !/^image\/(jpeg|png|webp|heic|heif|avif)$/.test(file.type)) return null;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    const edge = COPY_EDGE[kind];
    const scale = Math.min(1, edge / Math.max(bmp.width, bmp.height));
    const width = Math.max(1, Math.round(bmp.width * scale));
    const height = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, width, height);
    const encode = (type: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, COPY_QUALITY));
    const webp = await encode("image/webp");
    // Safari before 17 silently returns PNG for WebP requests: check what came back.
    const out = webp && webp.type === "image/webp" ? { blob: webp, mime: "image/webp" } : await encode("image/jpeg").then((j) => (j ? { blob: j, mime: "image/jpeg" } : null));
    if (!out) return null;
    // A photo that was already small: the original itself is the lightest copy.
    if (out.blob.size >= file.size && /^image\/(jpeg|png|webp)$/.test(file.type)) return { blob: file, mime: file.type };
    return out;
  } finally {
    bmp.close();
  }
}

type Bucket = { upload: (path: string, body: Blob, opts: { contentType: string; cacheControl: string; upsert?: boolean }) => Promise<{ error: unknown }> };

/**
 * Makes and uploads the display copy next to `path`. Never throws and never blocks the post:
 * without a copy, readers simply get the original.
 */
export async function uploadDisplayCopy(bucket: Bucket, path: string, file: Blob, kind: CopyKind): Promise<boolean> {
  if (!hasCopy(path)) return false;
  try {
    const copy = await makeDisplayCopy(file, kind);
    if (!copy) return false;
    const { error } = await bucket.upload(copyPath(path), copy.blob, { contentType: copy.mime, cacheControl: "31536000", upsert: false });
    return !error;
  } catch {
    return false;
  }
}
