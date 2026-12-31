"use server";

import { sharedCache } from "@/lib/shared-cache";
import { z } from "zod";
import { sendMessage } from "@/lib/actions";
import { shareTargets, type ShareTarget } from "@/lib/app-messages";
import { fetchPreview, firstUrl } from "@/lib/link-preview";
import { withinLimits } from "@/lib/rate-limit";
import { createClient, getViewer } from "@/lib/supabase/server";
import type { LinkPreview } from "@/lib/types";

/**
 * "Envoyer dans une discussion": a post, a page, a link or a text sent privately to one or more of
 * the member's conversations or groups, as WhatsApp shares (app/components/share/send-to-chat.tsx,
 * and the page /partager that other apps share into). The phones' own share sheets do the same
 * with the device token (app/api/app/conversations and app/api/app/send).
 */

export type Sent = { ok: true; sent: string[]; failed: { id: string; error: string }[] } | { ok: false; error: string };

const MAX_CHATS = 5;

/** The member's conversations and groups, latest first, where they may write. */
export async function chatTargets(): Promise<{ ok: true; items: ShareTarget[] } | { ok: false; error: string }> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "signed_out" };
  const supabase = await createClient();
  // Archived ones included: they only show up in a search, filtered on the phone as the member types.
  return { ok: true, items: await shareTargets(supabase, viewer.id, { max: 200, archived: true }) };
}

/**
 * One message in each conversation picked (up to five): the text the member wrote, then what is
 * shared, on its own line. sendMessage applies every rule of sending from the conversation itself
 * (membership, blocks, admins-only groups, the messages switch), conversation by conversation.
 * `key`: the same key sent again (the answer was lost) does not make second messages.
 */
export async function sendToChats(ids: string[], note: string, shared: string, key?: string): Promise<Sent> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "signed_out" };
  const list = z.array(z.string().uuid()).min(1).max(MAX_CHATS).safeParse(Array.from(new Set(ids)));
  if (!list.success) return { ok: false, error: "invalid" };
  const text = [note.trim(), shared.trim()].filter(Boolean).join("\n").slice(0, 4000);
  if (!text) return { ok: false, error: "empty" };
  if (!(await withinLimits(["send-to-chat", viewer.id, 30, 60], ["send-to-chat-hour", viewer.id, 300, 3600]))) return { ok: false, error: "rate" };
  const sent: string[] = [];
  const failed: { id: string; error: string }[] = [];
  for (const id of list.data) {
    const r = await sendMessage(id, text, [], null, [], key).catch(() => ({ ok: false as const, error: "network" }));
    if (r.ok) sent.push(id);
    else failed.push({ id, error: r.error ?? "error" });
  }
  if (!sent.length) return { ok: false, error: failed[0]?.error ?? "error" };
  return { ok: true, sent, failed };
}

const cachedPreview = sharedCache(async (url: string) => fetchPreview(url, 3500), ["chat-link-preview"], { revalidate: 6 * 3600 });

/**
 * The card under a message that holds a link (a shared post, a page, an article): fetched by the
 * server like a post's link card (lib/link-preview.ts: public addresses only, capped in size and
 * time), as anybody would see the page, so a shared post never shows more than its public page.
 */
export async function chatLinkPreview(text: string): Promise<LinkPreview | null> {
  const viewer = await getViewer();
  if (!viewer) return null;
  const url = firstUrl(text ?? "");
  if (!url || url.length > 500) return null;
  if (!(await withinLimits(["chat-preview", viewer.id, 120, 60]))) return null;
  return cachedPreview(url).catch(() => null);
}
