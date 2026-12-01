import { NextResponse, type NextRequest } from "next/server";
import { Resend } from "resend";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Mail sent to any address @politique-ci.com is received by Resend (MX receive.forge.rmta.net).
 * Resend posts an `email.received` webhook here and we forward the message, unchanged with its
 * attachments, to the owner's personal mailbox (MAIL_FORWARD_TO, comma-separated).
 *
 * Env: RESEND_INBOUND_API_KEY (full access: reading received mail needs more than the sending key),
 * RESEND_INBOUND_WEBHOOK_SECRET (whsec_… from the webhook), MAIL_FORWARD_TO, MAIL_FORWARD_FROM (optional).
 */
export async function POST(req: NextRequest) {
  const key = process.env.RESEND_INBOUND_API_KEY;
  const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET;
  const to = (process.env.MAIL_FORWARD_TO || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!key || !secret || to.length === 0) return NextResponse.json({ error: "not_configured" }, { status: 503 });

  const resend = new Resend(key);
  const payload = await req.text();
  let event: { type?: string; data?: { email_id?: string; to?: string[]; from?: string } };
  try {
    const headers = {
      id: req.headers.get("svix-id") || "",
      timestamp: req.headers.get("svix-timestamp") || "",
      signature: req.headers.get("svix-signature") || "",
    };
    event = resend.webhooks.verify({ payload, headers, webhookSecret: secret }) as typeof event;
  } catch {
    return NextResponse.json({ error: "bad_signature" }, { status: 401 });
  }
  if (event.type !== "email.received" || !event.data?.email_id) return NextResponse.json({ ok: true, skipped: true });

  // Never forward the forwarder's own mail back into the domain (no loops).
  const ownDomain = (addr: string) => /@politique-ci\.com>?$/i.test(addr.trim());
  if (to.some(ownDomain)) return NextResponse.json({ error: "forward_target_on_own_domain" }, { status: 500 });

  const from = process.env.MAIL_FORWARD_FROM || "POLITIQUE <boite@politique-ci.com>";
  const { data, error } = await resend.emails.receiving.forward(
    { emailId: event.data.email_id, to, from },
    { idempotencyKey: `fwd-${event.data.email_id}` },
  );
  if (error) {
    console.error("[mail/inbound] forward failed", error.message);
    return NextResponse.json({ error: error.message }, { status: 500 }); // Resend retries the webhook.
  }
  return NextResponse.json({ ok: true, id: data?.id });
}
