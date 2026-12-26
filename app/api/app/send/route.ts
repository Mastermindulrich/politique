import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { canSend, markReadFor, MAX_TEXT, messageIdFor, TAKEN, UUID } from "@/lib/app-messages";
import { DM_BUCKET } from "@/lib/dm-media";
import { withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";
import type { DmAttachment } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_PHOTOS = 4;
const MAX_BYTES = 15 * 1024 * 1024;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const MAX_TARGETS = 5;

/**
 * Sharing from another app straight into conversations, as on WhatsApp: Android lists the
 * member's recent conversations as people in its share sheet (mobile/android, ShareActivity.java),
 * and both phones' share sheets let the member pick up to five conversations or groups
 * (ShareActivity, and mobile/ios/App/PolitiqueShare). A text, a link and up to four photos become
 * one message of the member signed in to the app in each of them. Form fields: conversation
 * (repeated, up to five), text, photo (repeated), w0..w3 and h0..h3, and key (Android): the same key
 * sent again does not make a second message (messageIdFor).
 *
 * Called with the app's device token (lib/app-token.ts). The service role writes the message, so
 * lib/app-messages.ts canSend checks first what the database's insert policies would, at the pace
 * of replies from a notification (30 a minute, 500 an hour, one per conversation). Photos go into
 * the private bucket under <conversation>/<sender>/ like the ones sent from the app, one copy per
 * conversation: only its members may read them. The phone draws them again as JPEG first, which
 * drops their location and other hidden data.
 *
 * 200 { ok, id, sent: [conversation ids], failed: [{ conversation, error }] } when at least one
 * went; otherwise { error } with 400, 401, 403, 429 or 503 (the first refusal).
 */
export async function POST(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const cids = Array.from(new Set(form.getAll("conversation").map(String)));
  if (!cids.length || cids.length > MAX_TARGETS || !cids.every((c) => UUID.test(c))) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const text = String(form.get("text") ?? "").trim().slice(0, MAX_TEXT);
  const photos = form.getAll("photo").filter((f): f is File => typeof f !== "string").slice(0, MAX_PHOTOS);
  if (!text && !photos.length) return NextResponse.json({ error: "empty" }, { status: 400 });

  const checks = await Promise.all(cids.map((cid) => canSend(db, uid, cid)));
  const allowed = cids.filter((_, i) => !checks[i]);
  const failed: { conversation: string; error: string }[] = cids.flatMap((cid, i) => (checks[i] ? [{ conversation: cid, error: checks[i]!.error }] : []));
  if (!allowed.length) return NextResponse.json({ error: checks[0]!.error }, { status: checks[0]!.status });
  for (let i = 0; i < allowed.length; i++) {
    if (!(await withinLimits(["app-reply", uid, 30, 60], ["app-reply-hour", uid, 500, 3600]))) {
      if (i === 0) return NextResponse.json({ error: "rate" }, { status: 429 });
      for (const cid of allowed.splice(i)) failed.push({ conversation: cid, error: "rate" });
      break;
    }
  }

  // Read once, stored once per conversation.
  const files = photos.filter((f) => TYPES[f.type] && f.size <= MAX_BYTES);
  const bytes = await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())));
  const sent: string[] = [];
  let firstId: string | null = null;
  for (const cid of allowed) {
    const media: DmAttachment[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const ext = TYPES[f.type];
      const path = `${cid}/${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
      const { error } = await db.storage.from(DM_BUCKET).upload(path, bytes[i], { contentType: f.type, cacheControl: "31536000", upsert: false });
      if (error) continue;
      const k = photos.indexOf(f);
      const w = Number(form.get(`w${k}`)) || undefined;
      const h = Number(form.get(`h${k}`)) || undefined;
      media.push({ type: "image", path, name: `photo-${media.length + 1}.${ext}`, size: f.size, mime: f.type, ...(w && h ? { width: w, height: h } : {}) });
    }
    if (!text && !media.length) {
      failed.push({ conversation: cid, error: "upload" });
      continue;
    }
    const mine = messageIdFor(uid, cid, form.get("key"));
    const { data, error } = await db.from("messages").insert({ ...(mine ? { id: mine } : {}), conversation_id: cid, sender_id: uid, text, media }).select("id").single();
    if (mine && error?.code === TAKEN) {
      // This conversation has it already (only the answer was lost): the copies just made go.
      if (media.length) await db.storage.from(DM_BUCKET).remove(media.map((m) => m.path));
      sent.push(cid);
      firstId ??= mine;
      continue;
    }
    if (error || !data) {
      console.error("app-send refused", error?.code, error?.message);
      if (media.length) await db.storage.from(DM_BUCKET).remove(media.map((m) => m.path));
      failed.push({ conversation: cid, error: "refused" });
      continue;
    }
    await markReadFor(db, uid, cid);
    const id = (data as { id: string }).id;
    sent.push(cid);
    firstId ??= id;
    console.log(`app-send u=${uid.slice(0, 8)} c=${cid.slice(0, 8)} m=${id.slice(0, 8)} photos=${media.length}`);
  }
  if (!sent.length) {
    const why = failed[0]?.error ?? "refused";
    return NextResponse.json({ error: why }, { status: why === "upload" ? 400 : why === "rate" ? 429 : 403 });
  }
  return NextResponse.json({ ok: true, id: firstId, sent, failed });
}
