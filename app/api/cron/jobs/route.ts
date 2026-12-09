import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { closeStaleJobs, firecrawlUsed, importEducarriere, importEmploiCi, startRun } from "@/lib/jobs-import";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Daily reading of the job boards we index (vercel.json, 05:30 Abidjan, before people wake up):
 * Educarriere's newest page, then Emploi.ci. New offers are added, known ones refreshed, offers past
 * their date or gone from their board for three weeks are closed. A board that refuses our server is
 * read through Firecrawl (FIRECRAWL_API_KEY), within JOBS_FIRECRAWL_BUDGET pages a run.
 * JOBS_AUTO_IMPORT=off stops it.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET || "";
  const given = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(secret);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return new NextResponse("forbidden", { status: 403 });
  if (process.env.JOBS_AUTO_IMPORT === "off") return NextResponse.json({ ok: true, jobs: "off" });
  startRun();
  const fail = (e: unknown) => ({ ok: false as const, error: String(e) });
  const educarriere = await importEducarriere().catch(fail);
  const emploici = await importEmploiCi().catch(fail);
  const closed = await closeStaleJobs().catch(() => 0);
  const jobs = { educarriere, emploici, closed, firecrawl: firecrawlUsed() };
  // A failed reading (a board refusing us, a page we can't read) must show in the runtime errors,
  // or nobody sees that the list stopped being refreshed.
  if (!educarriere.ok) console.error("cron jobs: Educarriere reading failed:", educarriere.error);
  if (!emploici.ok) console.error("cron jobs: Emploi.ci reading failed:", emploici.error);
  console.log("cron jobs:", JSON.stringify(jobs));
  if (!educarriere.ok && !emploici.ok) return NextResponse.json({ ok: false, jobs }, { status: 502 });
  return NextResponse.json({ ok: true, jobs });
}
