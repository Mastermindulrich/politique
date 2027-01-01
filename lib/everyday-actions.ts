"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { communeById } from "@/lib/ci-geo";
import { ALERT_KINDS, ALERT_LEVELS, DOC_TYPES, OPPORTUNITY_KINDS, REPORT_CATEGORIES } from "@/lib/everyday";
import { fetchPharmacyWeek, storeWeek } from "@/lib/pharmacy-import";
import { currentPrices } from "@/lib/data/everyday";
import { monthRange, monthSource } from "@/lib/price-month";
import { isSiteMedia } from "@/lib/site-media";
import { createClient, getViewer } from "@/lib/supabase/server";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

async function member() {
  const v = await getViewer();
  if (!v) throw new Error("unauthenticated");
  return v;
}
const https = z.string().trim().max(500).regex(/^https:\/\//).optional().or(z.literal("").transform(() => undefined));
const commune = z.number().int().refine((n) => communeById.has(n));

// --- Commune alerts ------------------------------------------------------------------------
const alertSchema = z.object({
  communeId: commune.nullable(),
  kind: z.enum(ALERT_KINDS),
  level: z.enum(ALERT_LEVELS),
  title: z.string().trim().min(5).max(140),
  body: z.string().trim().max(1500),
  sourceUrl: https,
  sourceLabel: z.string().trim().max(120).optional(),
  endsAt: z.string().datetime({ offset: true }).optional().or(z.literal("").transform(() => undefined)),
});
/** Moderators, verified accounts and the commune's own officials (the database checks who). */
export async function publishAlert(input: z.input<typeof alertSchema>): Promise<Result> {
  const v = await member();
  const p = alertSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const d = p.data;
  const supabase = await createClient();
  const { error } = await supabase.from("commune_alerts").insert({
    commune_id: d.communeId, kind: d.kind, level: d.level, title: d.title, body: d.body,
    source_url: d.sourceUrl ?? null, source_label: d.sourceLabel || null, ends_at: d.endsAt ?? null, author_id: v.id,
  });
  if (error) return { ok: false, error: error.code === "42501" ? "forbidden" : error.message };
  revalidatePath("/ma-commune");
  revalidatePath("/ma-commune/alertes");
  return { ok: true };
}
export async function cancelAlert(id: string): Promise<Result> {
  await member();
  const supabase = await createClient();
  const { error } = await supabase.from("commune_alerts").update({ cancelled_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/ma-commune/alertes");
  return { ok: true };
}

// --- Neighbourhood reports and ideas --------------------------------------------------------
const propSchema = z.object({
  communeId: commune,
  kind: z.enum(["idee", "signalement"]),
  category: z.enum(REPORT_CATEGORIES).nullable(),
  title: z.string().trim().min(5).max(140),
  body: z.string().trim().min(1).max(2000),
  place: z.string().trim().max(160).optional(),
  photoUrl: https,
});
export async function createReportOrIdea(input: z.input<typeof propSchema>): Promise<Result<{ id: string }>> {
  const v = await member();
  const p = propSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const d = p.data;
  // Photos come from our own storage, in the member's own folder.
  if (d.photoUrl && !isSiteMedia(d.photoUrl, v.id)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("propositions").insert({
    author_id: v.id, commune_id: d.communeId, kind: d.kind, category: d.kind === "signalement" ? d.category ?? "autre" : null,
    title: d.title, body: d.body, place: d.place || null, photo_url: d.photoUrl ?? null,
  }).select("id").single();
  if (error || !data) return { ok: false, error: error?.message ?? "insert" };
  await supabase.from("proposition_votes").insert({ proposition_id: data.id, user_id: v.id });
  revalidatePath("/idees");
  revalidatePath("/ma-commune");
  return { ok: true, data: { id: data.id } };
}

// --- Document reminders ---------------------------------------------------------------------
const reminderSchema = z.object({
  docType: z.enum(DOC_TYPES),
  label: z.string().trim().max(80).optional(),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
    const t = Date.parse(s + "T00:00:00Z");
    return Number.isFinite(t) && t > Date.now() - 366 * 86_400_000 && t < Date.now() + 30 * 366 * 86_400_000;
  }),
});
export async function saveReminder(input: z.input<typeof reminderSchema>, id?: string): Promise<Result> {
  const v = await member();
  const p = reminderSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const row = { doc_type: p.data.docType, label: p.data.label || null, expires_on: p.data.expiresOn };
  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("document_reminders").update(row).eq("id", id).eq("user_id", v.id)
    : await supabase.from("document_reminders").insert({ ...row, user_id: v.id });
  if (error) return { ok: false, error: error.message.includes("too_many_reminders") ? "too_many" : error.message };
  revalidatePath("/demarches/rappels");
  return { ok: true };
}
export async function deleteReminder(id: string): Promise<Result> {
  const v = await member();
  const supabase = await createClient();
  const { error } = await supabase.from("document_reminders").delete().eq("id", id).eq("user_id", v.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/demarches/rappels");
  return { ok: true };
}

// --- Jobs and opportunities -------------------------------------------------------------------
const oppSchema = z.object({
  kind: z.enum(OPPORTUNITY_KINDS),
  title: z.string().trim().min(5).max(160),
  organisation: z.string().trim().min(2).max(160),
  communeId: commune.nullable(),
  place: z.string().trim().max(160).optional(),
  description: z.string().trim().max(4000),
  url: https,
  contact: z.string().trim().max(200).optional(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("").transform(() => undefined)),
  sourceLabel: z.string().trim().max(160).optional(),
  contract: z.string().trim().max(80).optional(),
  salary: z.string().trim().max(80).optional(),
  education: z.string().trim().max(120).optional(),
  experience: z.string().trim().max(120).optional(),
  /** Take applications here (the applicant's message, phone and CV reach the employer in the app). */
  inApp: z.boolean().optional(),
});
export async function publishOpportunity(input: z.input<typeof oppSchema>): Promise<Result<string>> {
  const v = await member();
  const p = oppSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const d = p.data;
  // An offer must say how to apply: here, on a site, or through a contact.
  if (!d.inApp && !d.url && !d.contact) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("opportunities").insert({
    kind: d.kind, title: d.title, organisation: d.organisation, commune_id: d.communeId, place: d.place || null,
    description: d.description, url: d.url ?? null, contact: d.contact || null, deadline: d.deadline ?? null,
    source_label: d.sourceLabel || null, author_id: v.id,
    contract: d.contract || null, salary: d.salary || null, education: d.education || null, experience: d.experience || null,
    in_app_apply: Boolean(d.inApp),
  }).select("id").single();
  if (error) return { ok: false, error: error.code === "42501" ? "forbidden" : error.message };
  revalidatePath("/demarches/emplois");
  return { ok: true, data: data.id as string };
}

// --- Official prices (moderators) ---------------------------------------------------------------
const priceSchema = z.object({
  product: z.string().regex(/^[a-z0-9_]{2,40}$/),
  label: z.string().trim().min(2).max(80),
  unit: z.string().trim().min(1).max(40),
  price: z.number().positive().max(10_000_000),
  validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal("").transform(() => undefined)),
  sourceLabel: z.string().trim().min(3).max(160),
  sourceUrl: https,
});
export async function savePrice(input: z.input<typeof priceSchema>): Promise<Result> {
  const v = await member();
  if (!v.is_moderator && !v.is_admin && !v.is_owner) return { ok: false, error: "forbidden" };
  const p = priceSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const d = p.data;
  const supabase = await createClient();
  const { error } = await supabase.from("price_notices").upsert({
    product: d.product, label: d.label, unit: d.unit, price_fcfa: d.price, valid_from: d.validFrom, valid_to: d.validTo ?? null,
    source_label: d.sourceLabel, source_url: d.sourceUrl ?? null,
  }, { onConflict: "product,valid_from" });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/ma-commune/prix");
  revalidatePath("/ma-commune");
  return { ok: true };
}

const monthSchema = z.object({
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  prices: z.array(z.object({ product: z.string().regex(/^[a-z0-9_]{2,40}$/), price: z.number().positive().max(10_000_000) })).min(1).max(30),
  media: z.string().trim().min(2).max(24),
  sourceUrl: z.string().trim().max(500).regex(/^https:\/\//),
});
/**
 * The whole monthly list in one go. One insert for all the products: members are told once, and
 * the page never shows half of a month. Names and units are the ones already stored.
 */
export async function saveMonthPrices(input: z.input<typeof monthSchema>): Promise<Result> {
  const v = await member();
  if (!v.is_moderator && !v.is_admin && !v.is_owner) return { ok: false, error: "forbidden" };
  const p = monthSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const d = p.data;
  const supabase = await createClient();
  const known = new Map((await currentPrices(supabase)).map((x) => [x.product, x]));
  if (new Set(d.prices.map((x) => x.product)).size !== d.prices.length || d.prices.some((x) => !known.has(x.product))) return { ok: false, error: "invalid" };
  const { from, to } = monthRange(d.month);
  const { error } = await supabase.from("price_notices").upsert(d.prices.map((x) => ({
    product: x.product, label: known.get(x.product)!.label, unit: known.get(x.product)!.unit, price_fcfa: x.price,
    valid_from: from, valid_to: to, source_label: monthSource(d.media, d.month), source_url: d.sourceUrl,
  })), { onConflict: "product,valid_from" });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/ma-commune/prix");
  revalidatePath("/ma-commune");
  return { ok: true };
}

// --- On-duty pharmacies ----------------------------------------------------------------------------
export async function importPharmacies(mode: "fetch" | "paste", pasted?: { html: string; label: string; url?: string }): Promise<Result<{ count: number; week: string }>> {
  const v = await member();
  if (!v.is_moderator && !v.is_admin && !v.is_owner) return { ok: false, error: "forbidden" };
  if (mode === "fetch") {
    const r = await fetchPharmacyWeek();
    if (!r.ok) return { ok: false, error: r.error };
    revalidatePath("/ma-commune/pharmacies");
    return { ok: true, data: { count: r.count, week: r.week } };
  }
  // Paste: the table copied from any official list, one pharmacy per line:
  // "zone ; pharmacie ; téléphone", with the week given on the first line "2026-11-28 ; 2026-12-04".
  const lines = (pasted?.html ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const week = lines.shift()?.split(/[;\t]/).map((s) => s.trim()) ?? [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week[0] ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(week[1] ?? "")) return { ok: false, error: "week" };
  const rows = lines.map((l) => l.split(/[;\t]/).map((s) => s.trim())).filter((c) => c.length >= 2 && c[1]).map((c) => ({ zone: c[0].slice(0, 120), name: c[1].slice(0, 120), phone: c[2]?.slice(0, 60) || null }));
  const label = (pasted?.label || "").trim().slice(0, 120);
  if (!label) return { ok: false, error: "source" };
  const r = await storeWeek({ starts_on: week[0], ends_on: week[1], rows }, { label, url: pasted?.url && /^https:\/\//.test(pasted.url) ? pasted.url : null });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath("/ma-commune/pharmacies");
  return { ok: true, data: { count: r.count, week: r.week } };
}
