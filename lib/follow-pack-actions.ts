"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isBuiltInPack } from "@/lib/follow-packs";
import { createClient, getViewer } from "@/lib/supabase/server";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };
const uuid = z.string().uuid();

/** Follow everyone in a pack. Returns how many new accounts are followed. */
export async function followPack(pack: string): Promise<Result<number>> {
  if (!(await getViewer())) return { ok: false, error: "unauthenticated" };
  if (!isBuiltInPack(pack) && !uuid.safeParse(pack).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("follow_pack", { pack });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/accueil");
  return { ok: true, data: Number(data ?? 0) };
}

const packSchema = z.object({
  title: z.string().trim().min(3).max(60),
  description: z.string().trim().max(200).optional(),
  members: z.array(z.string().uuid()).min(2).max(150),
});

export async function createPack(input: z.infer<typeof packSchema>): Promise<Result<string>> {
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const parsed = packSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { title, description, members } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase.from("follow_packs").insert({ created_by: viewer.id, title, description: description || null }).select("id").single();
  if (error || !data) return { ok: false, error: error?.message ?? "insert" };
  const ids = Array.from(new Set(members)).filter((id) => id !== viewer.id);
  const { error: e2 } = await supabase.from("follow_pack_members").insert(ids.map((profile_id, position) => ({ pack_id: data.id, profile_id, position })));
  if (e2) {
    await supabase.from("follow_packs").delete().eq("id", data.id);
    return { ok: false, error: e2.message };
  }
  revalidatePath("/listes");
  return { ok: true, data: data.id };
}

export async function deletePack(id: string): Promise<Result> {
  if (!(await getViewer())) return { ok: false, error: "unauthenticated" };
  if (!uuid.safeParse(id).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("follow_packs").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/listes");
  return { ok: true };
}

/** People to add to a pack, by name or @handle. */
export async function searchPeople(q: string) {
  if (!(await getViewer())) return [];
  const query = String(q ?? "").trim().replace(/^@/, "").slice(0, 40);
  if (query.length < 2) return [];
  const supabase = await createClient();
  const { data } = await supabase.rpc("search_profiles", { q: query, lim: 8 });
  return ((data ?? []) as { id: string; handle: string; display_name: string; avatar_url: string | null; verified: boolean }[]).map((p) => ({ id: p.id, handle: p.handle, display_name: p.display_name, avatar_url: p.avatar_url, verified: p.verified }));
}
