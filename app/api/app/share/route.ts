import { after, NextResponse, type NextRequest } from "next/server";
import { postIdFor, TAKEN } from "@/lib/app-messages";
import { appTokenUser } from "@/lib/app-token";
import { fetchPreview, firstUrl } from "@/lib/link-preview";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";
import type { Media } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_PHOTOS = 4;
const MAX_BYTES = 15 * 1024 * 1024;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/webp": "webp" };

/**
 * "Partager sur POLITIQUE" from another app's share sheet (mobile/ios/App/PolitiqueShare): text, a
 * link and up to four photos become a post of the member signed in to the app.
 *
 * Called by the share extension with the app's device token (lib/app-token.ts). The service role
 * writes the post, so the rules the database applies to a member's own insert are checked here
 * first: not suspended, posting switched on (posts_insert and switch_posts policies), the same
 * pace as posting from the app (8 a minute, 60 an hour), the word filter and the "same text twice"
 * check (trg_posts_before). The extension re-encodes photos as JPEG, which drops their location
 * and other hidden data.
 *
 * `key` (Android) names the post: the same key again, because the answer was lost on a weak network,
 * answers with the post that exists instead of a second one or "you already posted this".
 */
export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const text = String(form.get("text") ?? "").trim().slice(0, 1000);
  const photos = form.getAll("photo").filter((f): f is File => typeof f !== "string").slice(0, MAX_PHOTOS);
  if (!text && !photos.length) return NextResponse.json({ error: "empty" }, { status: 400 });
  const mine = postIdFor(uid, form.get("key"));
  if (mine) {
    const { data: there } = await db.from("posts").select("id").eq("id", mine).eq("author_id", uid).is("deleted_at", null).maybeSingle();
    if (there) return NextResponse.json({ id: mine, url: `/p/${mine}` });
  }

  const [{ data: profile, error: unknown }, suspended, allowed] = await Promise.all([
    db.from("profiles").select("id, lang").eq("id", uid).maybeSingle(),
    db.rpc("is_suspended", { uid }),
    db.rpc("feature_allowed", { k: "posting" }),
  ]);
  // Not known is neither "signed out" nor "allowed": the phone keeps the post and tries again.
  if (unknown || suspended.error || allowed.error) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!profile) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  if (suspended.data === true) return NextResponse.json({ error: "suspended" }, { status: 403 });
  if (allowed.data === false) return NextResponse.json({ error: "posting_off" }, { status: 403 });
  if (!(await withinLimits(["share", uid, 8, 60], ["share-hour", uid, 60, 3600]))) return NextResponse.json({ error: "rate" }, { status: 429 });
  if (text) {
    const [content, twin] = await Promise.all([
      db.rpc("check_content", { txt: text }),
      db.from("posts").select("id", { count: "exact", head: true }).eq("author_id", uid).eq("text", text).is("deleted_at", null).is("parent_id", null)
        .gt("created_at", new Date(Date.now() - 10 * 60_000).toISOString()),
    ]);
    if (content.error && /blocked_term|too_many_links|too_many_mentions/.test(content.error.message)) return NextResponse.json({ error: "content" }, { status: 422 });
    if ((twin.count ?? 0) > 0) return NextResponse.json({ error: "duplicate" }, { status: 409 });
  }

  const media: Media[] = [];
  for (const f of photos) {
    const ext = TYPES[f.type];
    if (!ext || f.size > MAX_BYTES) continue;
    const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await db.storage.from("politique-media").upload(path, f, { contentType: f.type, cacheControl: "31536000" });
    if (error) continue;
    const w = Number(form.get(`w${media.length}`)) || undefined;
    const h = Number(form.get(`h${media.length}`)) || undefined;
    media.push({ type: "image", url: db.storage.from("politique-media").getPublicUrl(path).data.publicUrl, ...(w && h ? { width: w, height: h } : {}) });
  }
  if (!text && !media.length) return NextResponse.json({ error: "upload" }, { status: 400 });

  const { data, error } = await db
    .from("posts")
    .insert({ ...(mine ? { id: mine } : {}), author_id: uid, kind: "post", text, media, visibility: "public", lang: (profile as { lang?: string }).lang === "en" ? "en" : "fr" })
    .select("id")
    .single();
  if (mine && error?.code === TAKEN) return NextResponse.json({ id: mine, url: `/p/${mine}` }); // it had arrived
  if (error || !data) return NextResponse.json({ error: "insert" }, { status: 500 });
  const id = (data as { id: string }).id;
  console.log(`app-share u=${uid.slice(0, 8)} post=${id.slice(0, 8)} photos=${media.length}`);

  const url = !media.length ? firstUrl(text) : null;
  if (url) {
    after(async () => {
      const preview = await fetchPreview(url, 3000);
      if (preview) await db.from("posts").update({ link: preview }).eq("id", id);
    });
  }
  return NextResponse.json({ id, url: `/p/${id}` });
}
