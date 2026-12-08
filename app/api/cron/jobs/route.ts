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
  const jobs = await importEmploiCi().catch((e: unknown) => ({ ok: false as const, error: String(e) }));
  // A failed reading (the board refusing us, a page we can't read) must show in the runtime errors,
  // or nobody sees that the list stopped being refreshed.
  if (!jobs.ok) {
    console.error("cron jobs: Emploi.ci reading failed:", jobs.error);
    return NextResponse.json({ ok: false, jobs }, { status: 502 });
  }
  console.log("cron jobs:", JSON.stringify(jobs));
  return NextResponse.json({ ok: true, jobs });
}
