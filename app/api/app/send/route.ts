import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { canSend, markReadFor, MAX_TEXT, UUID } from "@/lib/app-messages";
import { DM_BUCKET } from "@/lib/dm-media";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";
import type { DmAttachment } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_PHOTOS = 4;
const MAX_BYTES = 15 * 1024 * 1024;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Sharing from another app straight into a conversation (Android's share sheet lists the member's
 * recent conversations: mobile/android, ShareActivity.java). A text, a link and up to four photos
 * become one message of the member signed in to the app. Form fields: conversation, text, photo
 * (repeated), w0..w3 and h0..h3.
 *
 * Called with the app's device token (lib/app-token.ts). The service role writes the message, so
 * lib/app-messages.ts canSend checks first what the database's insert policies would, at the pace
 * of replies from a notification (30 a minute, 500 an hour). Photos go into the private bucket
 * under <conversation>/<sender>/ like the ones sent from the app; the phone draws them again as
 * JPEG first, which drops their location and other hidden data.
 *
 * 200 { ok, id }; errors { error } with 400, 401, 403, 429 or 503.
 */
export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const cid = String(form.get("conversation") ?? "");
  if (!UUID.test(cid)) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const text = String(form.get("text") ?? "").trim().slice(0, MAX_TEXT);
  const photos = form.getAll("photo").filter((f): f is File => typeof f !== "string").slice(0, MAX_PHOTOS);
  if (!text && !photos.length) return NextResponse.json({ error: "empty" }, { status: 400 });

  const refused = await canSend(db, uid, cid);
  if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
  if (!(await withinLimits(["app-reply", uid, 30, 60], ["app-reply-hour", uid, 500, 3600]))) return NextResponse.json({ error: "rate" }, { status: 429 });

  const media: DmAttachment[] = [];
  for (let i = 0; i < photos.length; i++) {
    const f = photos[i];
    const ext = TYPES[f.type];
    if (!ext || f.size > MAX_BYTES) continue;
    const path = `${cid}/${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    const { error } = await db.storage.from(DM_BUCKET).upload(path, f, { contentType: f.type, cacheControl: "31536000", upsert: false });
    if (error) continue;
    const w = Number(form.get(`w${i}`)) || undefined;
    const h = Number(form.get(`h${i}`)) || undefined;
    media.push({ type: "image", path, name: `photo-${i + 1}.${ext}`, size: f.size, mime: f.type, ...(w && h ? { width: w, height: h } : {}) });
  }
  if (!text && !media.length) return NextResponse.json({ error: "upload" }, { status: 400 });

  const { data, error } = await db.from("messages").insert({ conversation_id: cid, sender_id: uid, text, media }).select("id").single();
  if (error || !data) {
    console.error("app-send refused", error?.code, error?.message);
    if (media.length) await db.storage.from(DM_BUCKET).remove(media.map((m) => m.path));
    return NextResponse.json({ error: "refused" }, { status: 403 });
  }
  await markReadFor(db, uid, cid);
  const id = (data as { id: string }).id;
  console.log(`app-send u=${uid.slice(0, 8)} c=${cid.slice(0, 8)} m=${id.slice(0, 8)} photos=${media.length}`);
  return NextResponse.json({ ok: true, id });
}
