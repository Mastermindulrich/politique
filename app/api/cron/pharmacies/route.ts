import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { fetchPharmacyWeek } from "@/lib/pharmacy-import";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Second daily look at the on-duty pharmacy lists (vercel.json, 13:00 Abidjan), plus one every
 * hour from Saturday 8:30 to Sunday night (`?run=saturday`, `?run=sunday`). The new week starts on
 * Saturday at 8 AM and the site usually posts it then, but it can be hours late (2 January 2027).
 * A weekend is when people need it most, so we keep looking until it is out. Lists already loaded
 * for today are not read again: once the week is in, these runs cost two small counts.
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
