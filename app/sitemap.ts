import type { MetadataRoute } from "next";
import { site } from "@/lib/content";
import { library } from "@/lib/library";
import { showcases } from "@/lib/communes";
import { demarches } from "@/lib/demarches";
import { pharmacyCommunes } from "@/lib/data/everyday";
import { PHARMACIES_PATH } from "@/lib/pharmacy-meta";
import { PRICES_PATH } from "@/lib/price-meta";
import { readAll } from "@/lib/supabase/read-all";
import { withRetries } from "@/lib/with-retries";
import { createPublicClient, supabaseConfigured } from "@/lib/supabase/server";

// Rebuilt at most once an hour: new élus and job offers reach Google without a deploy.
export const revalidate = 3600;

type Entry = MetadataRoute.Sitemap[number];

/**
 * Pages anyone can read without an account, the ones Google should know about.
 * Fixed pages come from the code; each élu's page and each open job offer come from the
 * database (public rows only, read signed out).
 *
 * If the database does not answer, this fails on purpose once the site is up: Next then keeps
 * serving the last whole list and tries again. A short list answered with a 200 would tell Google
 * that every job offer and élu is gone (a slow minute did that during a deploy on 26 December
 * 2026). Only a build, which has no earlier list to keep, falls back to the fixed pages.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const page = (path: string, priority: number, changeFrequency: Entry["changeFrequency"] = "weekly"): Entry => ({
    url: `${site.origin}${path}`,
    lastModified: now,
    changeFrequency,
    priority,
  });
  const fixed: MetadataRoute.Sitemap = [
    { ...page("/", 1, "daily"), alternates: { languages: { fr: `${site.origin}/`, en: `${site.origin}/en` } } },
    { ...page("/en", 0.8, "daily"), alternates: { languages: { fr: `${site.origin}/`, en: `${site.origin}/en` } } },
    page("/elus", 0.9),
    page("/decouvertes", 0.8),
    page("/demarches", 0.9),
    page("/demarches/emplois", 0.8, "daily"),
    page("/demarches/elections", 0.6, "monthly"),
    page(PHARMACIES_PATH, 0.8, "daily"),
    page(PRICES_PATH, 0.7, "weekly"),
    page("/bibliotheque", 0.7),
    page("/regles", 0.3, "monthly"),
    page("/confidentialite", 0.3, "monthly"),
    page("/jeunes", 0.3, "monthly"),
    ...demarches.map((d) => page(`/demarches/${d.id}`, 0.7, "monthly")),
    ...showcases.map((s) => page(`/decouvertes/${s.slug}`, 0.6, "monthly")),
    ...library.map((e) => page(`/bibliotheque/${e.id}`, 0.5, "monthly")),
    page("/ma-commune/alertes", 0.6, "daily"),
    page("/ma-commune/numeros", 0.6, "monthly"),
    page("/idees", 0.5, "daily"),
    page("/listes", 0.4),
  ];
  return [...fixed, ...(await fromDatabase())];
}

async function fromDatabase(): Promise<MetadataRoute.Sitemap> {
  if (!supabaseConfigured) return [];
  try {
    return await withRetries(readDatabase);
  } catch (e) {
    if (process.env.NEXT_PHASE !== "phase-production-build") throw e;
    console.warn("sitemap: built with the fixed pages only", (e as Error).message);
    return [];
  }
}

async function readDatabase(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const db = createPublicClient();
  // Abidjan is on UTC: an offer whose deadline was yesterday is out even before the daily close.
  const today = new Date().toISOString().slice(0, 10);
  // Read whole, page by page: one request stops at 1,000 rows (600 open offers were missing).
  const [officials, jobs, towns] = await Promise.all([
    readAll((from, to) => db.from("officials").select("id, updated_at").order("full_name").order("id").range(from, to), { max: 10_000 }),
    readAll((from, to) => db.from("opportunities").select("id, created_at").eq("status", "open").eq("is_hidden", false).or(`deadline.is.null,deadline.gte.${today}`).order("created_at", { ascending: false }).order("id").range(from, to), { max: 20_000 }),
    // Each town with pharmacies on duty this week has its own page (lib/pharmacy-meta.ts).
    pharmacyCommunes(db),
  ]);
  const error = officials.error ?? jobs.error;
  if (error) throw new Error(error.message);
  const out: MetadataRoute.Sitemap = [];
  for (const o of (officials.data ?? []) as { id: string; updated_at: string | null }[])
    out.push({ url: `${site.origin}/elus/${o.id}`, lastModified: o.updated_at ? new Date(o.updated_at) : undefined, changeFrequency: "weekly", priority: 0.6 });
  for (const j of (jobs.data ?? []) as { id: string; created_at: string }[])
    out.push({ url: `${site.origin}/demarches/emplois/${j.id}`, lastModified: new Date(j.created_at), changeFrequency: "weekly", priority: 0.5 });
  for (const id of [...towns.keys()].sort((a, b) => a - b))
    out.push({ url: `${site.origin}${PHARMACIES_PATH}?commune=${id}`, lastModified: now, changeFrequency: "daily", priority: 0.7 });
  return out;
}
