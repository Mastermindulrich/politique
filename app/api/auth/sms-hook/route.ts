import { NextResponse } from "next/server";
import { deliverOtp, verifyHook } from "@/lib/sms";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Supabase Auth "Send SMS" hook: Supabase made a phone code and asks us to deliver it.
 * Signed with SEND_SMS_HOOK_SECRET (Standard Webhooks). Payload: { user: { phone, user_metadata }, sms: { otp } }.
 */
export async function POST(req: Request) {
  const body = await req.text();
  const ok = verifyHook(body, {
    id: req.headers.get("webhook-id"),
    timestamp: req.headers.get("webhook-timestamp"),
    signature: req.headers.get("webhook-signature"),
  });
  if (!ok) return NextResponse.json({ error: { http_code: 401, message: "bad signature" } }, { status: 401 });
  let p: { user?: { id?: string; phone?: string; user_metadata?: { lang?: string } }; sms?: { otp?: string } };
  try {
    p = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: { http_code: 400, message: "bad payload" } }, { status: 400 });
  }
  const phone = p.user?.phone ? `+${p.user.phone.replace(/^\+/, "")}` : "";
  const otp = p.sms?.otp ?? "";
  if (!/^\+[1-9]\d{7,14}$/.test(phone) || !/^\d{4,10}$/.test(otp)) return NextResponse.json({ error: { http_code: 400, message: "missing phone or code" } }, { status: 400 });
  const r = await deliverOtp(phone, otp, await memberLang(p.user?.id, p.user?.user_metadata?.lang));
  if (!r.ok) return NextResponse.json({ error: { http_code: 502, message: "delivery failed" } }, { status: 502 });
  return NextResponse.json({});
}

/**
 * The language the member uses now (their profile, changed in Paramètres), not the one they signed
 * up in: the sign-up note in the login's metadata never changes afterwards.
 */
async function memberLang(id: string | undefined, signedUpIn: string | undefined): Promise<"fr" | "en"> {
  const fallback = signedUpIn === "en" ? "en" : "fr";
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return fallback;
  const admin = createServiceClient();
  if (!admin) return fallback;
  const { data } = await admin.from("profiles").select("lang").eq("id", id).maybeSingle();
  const lang = (data as { lang?: string } | null)?.lang;
  return lang === "en" || lang === "fr" ? lang : fallback;
}
