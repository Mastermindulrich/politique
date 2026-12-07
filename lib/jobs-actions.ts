"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { APPLICATION_STATUSES, JOB_REPORT_REASONS } from "@/lib/everyday";
import { createClient, createServiceClient, getViewer } from "@/lib/supabase/server";

// What members do with offers: apply, save, report, and (employers) close an offer and answer applicants.
// The database decides who may (migration 0030): these only shape the request and the answer.

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: "auth" | "invalid" | "phone" | "closed" | "twice" | "forbidden" | "failed" };
const uuid = z.string().uuid();

async function member() {
  const v = await getViewer();
  return v ?? null;
}
const touch = (id?: string) => {
  revalidatePath("/demarches/emplois");
  if (id) revalidatePath(`/demarches/emplois/${id}`);
};

const applySchema = z.object({
  id: uuid,
  message: z.string().trim().max(3000),
  phone: z.string().trim().max(40).optional(),
  cvPath: z.string().max(300).optional(),
  cvName: z.string().trim().max(200).optional(),
});
/** Applies to an offer whose employer takes applications here. Needs a confirmed phone (or the badge). */
export async function applyToOpportunity(input: z.input<typeof applySchema>): Promise<Result> {
  const v = await member();
  if (!v) return { ok: false, error: "auth" };
  const p = applySchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const d = p.data;
  // The file must sit in the applicant's own folder of the private bucket.
  if (d.cvPath && !d.cvPath.startsWith(`${v.id}/`)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data: can } = await supabase.rpc("can_apply_jobs");
  if (!can) return { ok: false, error: "phone" };
  const { error } = await supabase.from("opportunity_applications").insert({
    opportunity_id: d.id, applicant_id: v.id, message: d.message, phone: d.phone || null, cv_path: d.cvPath || null, cv_name: d.cvName || null,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "twice" : error.code === "42501" ? "closed" : "failed" };
  touch(d.id);
  return { ok: true };
}

/** Takes an application back (the file goes too). */
export async function withdrawApplication(id: string): Promise<Result> {
  const v = await member();
  if (!v || !uuid.safeParse(id).success) return { ok: false, error: "auth" };
  const supabase = await createClient();
  const { data } = await supabase.from("opportunity_applications").delete().eq("opportunity_id", id).eq("applicant_id", v.id).select("cv_path").maybeSingle();
  if (data?.cv_path) await supabase.storage.from("politique-cv").remove([data.cv_path]);
  touch(id);
  return { ok: true };
}

export async function saveOpportunity(id: string, on: boolean): Promise<Result> {
  const v = await member();
  if (!v) return { ok: false, error: "auth" };
  if (!uuid.safeParse(id).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = on
    ? await supabase.from("opportunity_saves").upsert({ user_id: v.id, opportunity_id: id }, { onConflict: "user_id,opportunity_id", ignoreDuplicates: true })
    : await supabase.from("opportunity_saves").delete().eq("user_id", v.id).eq("opportunity_id", id);
  if (error) return { ok: false, error: "failed" };
  revalidatePath("/demarches/emplois/mon-espace");
  return { ok: true };
}

const reportSchema = z.object({ id: uuid, reason: z.enum(JOB_REPORT_REASONS), note: z.string().trim().max(500).optional() });
/** "This offer is closed / asks for money / is wrong". One report per member and offer. */
export async function reportOpportunity(input: z.input<typeof reportSchema>): Promise<Result> {
  const v = await member();
  if (!v) return { ok: false, error: "auth" };
  const p = reportSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("opportunity_reports").insert({ opportunity_id: p.data.id, user_id: v.id, reason: p.data.reason, note: p.data.note || null });
  if (error && error.code !== "23505") return { ok: false, error: "failed" };
  touch(p.data.id);
  return { ok: true };
}

/** The employer (or a moderator) closes an offer, or opens it again. */
export async function setOpportunityOpen(id: string, open: boolean): Promise<Result> {
  const v = await member();
  if (!v) return { ok: false, error: "auth" };
  if (!uuid.safeParse(id).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const mod = v.is_moderator || v.is_admin || v.is_owner;
  const { data, error } = await supabase.from("opportunities")
    .update(open ? { status: "open" } : { status: "closed", closed_reason: mod ? "Fermée par la modération" : "Fermée par l'employeur" })
    .eq("id", id).select("id");
  if (error || !data?.length) return { ok: false, error: "forbidden" };
  touch(id);
  return { ok: true };
}

const statusSchema = z.object({ id: uuid, status: z.enum(APPLICATION_STATUSES) });
/** The employer moves an application along; the applicant is told when it is shortlisted, declined or hired. */
export async function setApplicationStatus(input: z.input<typeof statusSchema>): Promise<Result> {
  const v = await member();
  if (!v) return { ok: false, error: "auth" };
  const p = statusSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("opportunity_applications").update({ status: p.data.status }).eq("id", p.data.id).select("opportunity_id");
  if (error || !data?.length) return { ok: false, error: "forbidden" };
  touch(data[0].opportunity_id);
  return { ok: true };
}

/** A five-minute link to an applicant's CV, for the applicant and for the employer who received it. */
export async function cvLink(applicationId: string): Promise<Result<string>> {
  const v = await member();
  if (!v) return { ok: false, error: "auth" };
  if (!uuid.safeParse(applicationId).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  // Row-level security answers only for the applicant, the offer's author, or a moderator.
  const { data } = await supabase.from("opportunity_applications").select("id, cv_path, status, applicant_id").eq("id", applicationId).maybeSingle();
  if (!data?.cv_path) return { ok: false, error: "forbidden" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "failed" };
  const { data: signed } = await svc.storage.from("politique-cv").createSignedUrl(data.cv_path, 300);
  if (!signed?.signedUrl) return { ok: false, error: "failed" };
  if (data.status === "sent" && data.applicant_id !== v.id) await supabase.from("opportunity_applications").update({ status: "seen" }).eq("id", applicationId);
  return { ok: true, data: signed.signedUrl };
}
