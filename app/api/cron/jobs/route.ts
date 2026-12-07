import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { importEmploiCi } from "@/lib/jobs-import";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Daily reading of the job boards we index (vercel.json, 05:30 Abidjan, before people wake up).
 * New offers are added, known ones refreshed, and offers gone from their board for three weeks are
 * closed. JOBS_AUTO_IMPORT=off stops it.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET || "";
  const given = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(secret);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return new NextResponse("forbidden", { status: 403 });
  if (process.env.JOBS_AUTO_IMPORT === "off") return NextResponse.json({ ok: true, jobs: "off" });
  const jobs = await importEmploiCi().catch((e: unknown) => ({ ok: false, error: String(e) }));
  return NextResponse.json({ ok: true, jobs });
}
