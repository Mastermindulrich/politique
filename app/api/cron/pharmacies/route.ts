import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { fetchPharmacyWeek } from "@/lib/pharmacy-import";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Second daily look at the on-duty pharmacy lists (vercel.json, 13:00 Abidjan), plus one on
 * Saturdays at 8:30 (`?run=saturday`). The new week starts on Saturday at 8 AM and the site posts
 * it around then, after the 07:00 job has run: without the Saturday look, last week's list (no
 * longer on duty) stayed up until 13:00 on the busiest morning. Lists already loaded for today
 * are not read again.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET || "";
  const given = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(secret);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return new NextResponse("forbidden", { status: 403 });
  if (process.env.PHARMACY_AUTO_IMPORT === "off") return NextResponse.json({ ok: true, pharmacies: "off" });
  const pharmacies = await fetchPharmacyWeek({ onlyMissing: true }).catch((e: unknown) => ({ ok: false, error: String(e) }));
  return NextResponse.json({ ok: true, pharmacies });
}
