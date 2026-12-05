"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient, getViewer } from "@/lib/supabase/server";
import { runNotesScoring } from "@/lib/notes-run";

/** Notes de contexte (0023_context_notes.sql). The database checks who may do what. */

type Result = { ok: true } | { ok: false; error: string };
const uuid = z.string().uuid();
const KNOWN = ["not_signed_in", "not_allowed", "notes_too_new", "notes_own_post", "notes_daily_limit", "notes_already", "notes_cannot_rate", "not_found"];
const code = (m: string) => KNOWN.find((k) => m.includes(k)) ?? "failed";

const noteSchema = z.object({
  postId: uuid,
  text: z.string().trim().min(10).max(500),
  source: z.string().trim().url().max(500).regex(/^https?:\/\//),
  kind: z.enum(["trompeur", "manque_contexte", "pas_trompeur"]),
});

export async function writeNote(input: z.input<typeof noteSchema>): Promise<Result> {
  if (!(await getViewer())) return { ok: false, error: "unauthenticated" };
  const p = noteSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("write_note", { pid: p.data.postId, note: p.data.text, source: p.data.source, kind: p.data.kind });
  if (error) return { ok: false, error: code(error.message) };
  revalidatePath(`/p/${p.data.postId}`);
  return { ok: true };
}

export async function rateNote(noteId: string, value: 0 | 0.5 | 1 | null, postId?: string): Promise<Result> {
  if (!(await getViewer())) return { ok: false, error: "unauthenticated" };
  if (!uuid.safeParse(noteId).success || ![0, 0.5, 1, null].includes(value)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("rate_note", { nid: noteId, val: value });
  if (error) return { ok: false, error: code(error.message) };
  // Scores move with each rating; the scorer runs after the answer is sent, at most every 3 minutes.
  after(() => runNotesScoring().catch(() => undefined));
  if (postId && uuid.safeParse(postId).success) revalidatePath(`/p/${postId}`);
  return { ok: true };
}

export async function deleteMyNote(noteId: string, postId?: string): Promise<Result> {
  if (!(await getViewer())) return { ok: false, error: "unauthenticated" };
  if (!uuid.safeParse(noteId).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_my_note", { nid: noteId });
  if (error) return { ok: false, error: code(error.message) };
  if (postId && uuid.safeParse(postId).success) revalidatePath(`/p/${postId}`);
  return { ok: true };
}
