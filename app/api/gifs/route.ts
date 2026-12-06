import { NextResponse, type NextRequest } from "next/server";
import { withinLimits } from "@/lib/rate-limit";
import { getViewer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** GIFs for the message composer, from GIPHY (key in GIPHY_API_KEY). Members only. */
export type GifResult = { id: string; url: string; width: number; height: number; title: string };

type GiphyImage = { url?: string; webp?: string; width?: string; height?: string };
type GiphyRow = { id: string; title?: string; images?: { fixed_width?: GiphyImage; fixed_width_downsampled?: GiphyImage } };

const GIPHY = /^https:\/\/(media[0-9]?|i)\.giphy\.com\/[A-Za-z0-9_./?=&%-]+$/;

export async function GET(req: NextRequest) {
  const key = process.env.GIPHY_API_KEY;
  if (!key) return NextResponse.json({ error: "disabled" }, { status: 404 });
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  // The search box asks at each pause in typing; a script emptying our GIPHY quota does not get far.
  if (!(await withinLimits(["gifs", viewer.id, 150, 600]))) return NextResponse.json({ error: "rate" }, { status: 429 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 50);
  const offset = Math.min(Math.max(Number(req.nextUrl.searchParams.get("offset")) || 0, 0), 400);
  const params = new URLSearchParams({ api_key: key, limit: "24", offset: String(offset), rating: "pg-13", bundle: "messaging_non_clips" });
  if (q) {
    params.set("q", q);
    params.set("lang", viewer.lang === "en" ? "en" : "fr");
  }
  const res = await fetch(`https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}?${params}`, { next: { revalidate: q ? 600 : 1800 }, signal: AbortSignal.timeout(6000) }).catch(() => null);
  if (!res?.ok) return NextResponse.json({ error: "unavailable" }, { status: 502 });
  const body = (await res.json().catch(() => null)) as { data?: GiphyRow[] } | null;
  const gifs: GifResult[] = [];
  for (const g of body?.data ?? []) {
    const img = g.images?.fixed_width ?? g.images?.fixed_width_downsampled;
    const url = img?.webp || img?.url;
    if (!url || !GIPHY.test(url) || url.length > 400 || !/^[A-Za-z0-9]+$/.test(g.id)) continue;
    gifs.push({ id: g.id, url, width: Number(img?.width) || 200, height: Number(img?.height) || 200, title: (g.title ?? "").slice(0, 140) });
  }
  return NextResponse.json({ gifs, next: gifs.length ? offset + 24 : null }, { headers: { "Cache-Control": "private, max-age=300" } });
}
