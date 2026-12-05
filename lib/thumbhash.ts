"use client";
// Blurred photo previews with ThumbHash (Evan Wallace, MIT, https://github.com/evanw/thumbhash).
// When a photo is posted, the phone shrinks it to 100 px and stores about 25 bytes describing its
// colours and shape. Readers see that soft preview at once, and the real photo fades in over it.
import { rgbaToThumbHash, thumbHashToDataURL } from "thumbhash";

/** Base64 ThumbHash of a photo, or null when the browser cannot read it (never blocks a post). */
export async function thumbHashOf(file: Blob): Promise<string | null> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    try {
      const scale = 100 / Math.max(bmp.width, bmp.height);
      const w = Math.max(1, Math.round(bmp.width * Math.min(1, scale)));
      const h = Math.max(1, Math.round(bmp.height * Math.min(1, scale)));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bmp, 0, 0, w, h);
      const hash = rgbaToThumbHash(w, h, ctx.getImageData(0, 0, w, h).data);
      return btoa(String.fromCharCode(...hash));
    } finally {
      bmp.close();
    }
  } catch {
    return null;
  }
}

const cache = new Map<string, string>();

/** The preview as a tiny PNG data URL, or undefined for a missing or broken hash. */
export function thumbHashUrl(hash?: string): string | undefined {
  if (!hash) return undefined;
  const hit = cache.get(hash);
  if (hit) return hit;
  try {
    const bytes = Uint8Array.from(atob(hash), (c) => c.charCodeAt(0));
    const url = thumbHashToDataURL(bytes);
    if (cache.size > 300) cache.clear();
    cache.set(hash, url);
    return url;
  } catch {
    return undefined;
  }
}
