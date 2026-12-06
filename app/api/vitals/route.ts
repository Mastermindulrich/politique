import { NextResponse } from "next/server";
import { z } from "zod";
import { clientNetwork, withinLimits } from "@/lib/rate-limit";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Speed measured on members' phones (app/components/shell/web-vitals.tsx). Anonymous: no member
 * id, no IP is stored, only the kind of page. Batches of at most 10 measures.
 */
const row = z.object({
  route: z.string().max(80).regex(/^\/[A-Za-z0-9/_\-[\]]*$/),
  metric: z.enum(["LCP", "INP", "CLS", "TTFB", "FCP"]),
  value: z.number().min(0).max(599999),
  rating: z.enum(["good", "needs-improvement", "poor"]).optional(),
  device: z.enum(["app", "mobile", "desktop"]),
  connection: z.string().max(10).optional(),
});
const body = z.array(row).min(1).max(10);

export async function POST(req: Request) {
  const text = await req.text();
  if (text.length > 4000) return new NextResponse(null, { status: 413 });
  let parsed;
  try {
    parsed = body.safeParse(JSON.parse(text));
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (!parsed.success) return new NextResponse(null, { status: 400 });
  // Open to visitors: one network address cannot fill the table (a page sends two or three batches).
  if (!(await withinLimits(["vitals", await clientNetwork(req), 120, 600]))) return new NextResponse(null, { status: 429 });
  const svc = createServiceClient();
  if (svc) await svc.from("web_vitals").insert(parsed.data.map((r) => ({ ...r, rating: r.rating ?? null, connection: r.connection ?? null })));
  return new NextResponse(null, { status: 204 });
}
