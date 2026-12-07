import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { fetchPharmacyWeek } from "@/lib/pharmacy-import";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Second daily look at the on-duty pharmacy lists (vercel.json, 13:00 Abidjan). The new week
 * starts on Saturday at 8 AM and the site often posts it later in the morning, after the 07:00
 * job has run; this catches it the same day. Lists already loaded for today are not read again.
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
