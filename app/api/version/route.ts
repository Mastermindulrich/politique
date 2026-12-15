import { NextResponse } from "next/server";
import { PAGE_BUILD } from "@/lib/site-version";

// Which build the server runs now (lib/site-version.ts). Tiny, public, never cached.
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ v: PAGE_BUILD }, { headers: { "Cache-Control": "no-store" } });
}
