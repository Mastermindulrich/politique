"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient, getViewer } from "@/lib/supabase/server";

/** Who can reply and hidden replies (0022_conversation_controls.sql). The database checks who may. */

type Result = { ok: true } | { ok: false; error: string };
const uuid = z.string().uuid();
const policy = z.enum(["everyone", "following", "mentioned", "nobody"]);

export async function setReplyPolicy(postId: string, value: string): Promise<Result> {
  if (!(await getViewer())) return { ok: false, error: "unauthenticated" };
  if (!uuid.safeParse(postId).success || !policy.safeParse(value).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_reply_policy", { pid: postId, policy: value });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/p/${postId}`);
  return { ok: true };
}

export async function hideReply(replyId: string, hide: boolean, rootId?: string | null): Promise<Result> {
  if (!(await getViewer())) return { ok: false, error: "unauthenticated" };
  if (!uuid.safeParse(replyId).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("hide_reply", { rid: replyId, hide: Boolean(hide) });
  if (error) return { ok: false, error: error.message };
  if (rootId && uuid.safeParse(rootId).success) revalidatePath(`/p/${rootId}`);
  return { ok: true };
}
