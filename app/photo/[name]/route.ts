import sharp from "sharp";
import { photoKey, photoUrl, SCREEN_WIDTHS, showcases, type Photo, type ScreenWidth } from "@/lib/communes";

/**
 * Commune photos (Wikimedia Commons, Openverse) as light WebP copies on our own address:
 * /photo/<key>-<width>.webp, written by photoSrc(). Only the photos of our own list and three
 * widths exist, so this cannot be used to fetch anything else. The host keeps each copy near the
 * readers for a year; the source file is kept a month between releases, so a new release does not
 * ask the photo sites again. When a copy cannot be made, the reader is sent to the original.
 * Credits stay next to the photos on the commune's page.
 */
export const maxDuration = 30;

const photos = new Map<string, Photo>(showcases.flatMap((s) => s.photos.map((p) => [photoKey(p), p] as const)));

async function source(url: string): Promise<Buffer> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, {
      headers: { "User-Agent": "POLITIQUE/1.0 (https://www.politique-ci.com)" },
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 30 * 86400 },
    }).catch(() => null);
    if (res?.ok) return Buffer.from(await res.arrayBuffer());
    // 4xx other than "too many": asking again changes nothing.
    if (i || (res && res.status !== 429 && res.status < 500)) throw new Error(`photo source answered ${res?.status ?? "nothing"}`);
    await new Promise((r) => setTimeout(r, 1200));
  }
}

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const [, key = "", width = ""] = /^([a-z0-9]{2,20})-(\d{3,4})\.webp$/.exec((await params).name) ?? [];
  const photo = photos.get(key);
  const w = Number(width) as ScreenWidth;
  if (!photo || !Object.hasOwn(SCREEN_WIDTHS, w)) return new Response(null, { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
  const url = photoUrl(photo, SCREEN_WIDTHS[w]);
  try {
    const out = await sharp(await source(url)).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
    return new Response(new Uint8Array(out), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "public, max-age=2592000, immutable",
        "Vercel-CDN-Cache-Control": "public, max-age=31536000, stale-while-revalidate=31536000",
      },
    });
  } catch (e) {
    console.warn("commune photo:", key, w, e instanceof Error ? e.message : e);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  }
}
