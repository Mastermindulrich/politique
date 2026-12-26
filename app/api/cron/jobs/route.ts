import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { closeStaleJobs, firecrawlUsed, importAej, importEducarriere, importEmploiCi, startRun } from "@/lib/jobs-import";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const BOARDS = ["educarriere", "aej", "emploici"] as const;
type Board = (typeof BOARDS)[number];

/**
 * Daily reading of the job boards we index (vercel.json, from 05:30 Abidjan, before people wake up).
 * Each board has its own run (?board=educarriere, aej, emploici) so a long one can't eat another's time:
 * Educarriere and the Agence Emploi Jeunes are read whole (about 1,000 and 200 open offers), Emploi.ci
 * from its newest pages. New offers are added, known ones refreshed, offers past their date or gone from
 * their board for three weeks are closed. A board that refuses our server is read through Firecrawl
 * (FIRECRAWL_API_KEY), within JOBS_FIRECRAWL_BUDGET pages a run. Without ?board, all three, in turn.
 * Educarriere is read a second time at 11:35 (&run=midday): its server is often too slow at dawn (nothing
 * came on 5 days out of 7, 19 to 25 December 2026), and reading it again only adds what is new.
 * JOBS_AUTO_IMPORT=off stops it.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET || "";
  const given = Buffer.from((req.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""));
  const wanted = Buffer.from(secret);
  if (!secret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) return new NextResponse("forbidden", { status: 403 });
  if (process.env.JOBS_AUTO_IMPORT === "off") return NextResponse.json({ ok: true, jobs: "off" });
  const asked = new URL(req.url).searchParams.get("board");
  const boards: readonly Board[] = asked ? BOARDS.filter((b) => b === asked) : BOARDS;
  if (!boards.length) return NextResponse.json({ ok: false, error: "unknown board" }, { status: 400 });
  startRun();
  // Leave time to store what was read before the 300-second limit.
  const start = Date.now();
  const share = Math.floor(230_000 / boards.length);
  const fail = (e: unknown) => ({ ok: false as const, error: String(e) });
  const jobs: Record<string, unknown> = {};
  let failed = 0;
  for (const [i, b] of boards.entries()) {
    const deadline = start + share * (i + 1);
    const r = b === "educarriere" ? await importEducarriere({ deadline }).catch(fail)
      : b === "aej" ? await importAej({ deadline }).catch(fail)
      : await importEmploiCi().catch(fail);
    jobs[b] = r;
    // A failed reading (a board refusing us, a page we can't read) must show in the runtime errors,
    // or nobody sees that the list stopped being refreshed.
    if (!r.ok) { failed++; console.error(`cron jobs: ${b} reading failed:`, r.error); }
  }
  jobs.closed = await closeStaleJobs().catch(() => 0);
  jobs.firecrawl = firecrawlUsed();
  console.log("cron jobs:", JSON.stringify(jobs));
  if (failed === boards.length) return NextResponse.json({ ok: false, jobs }, { status: 502 });
  return NextResponse.json({ ok: true, jobs });
}
