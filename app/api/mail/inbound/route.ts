import { NextResponse, type NextRequest } from "next/server";
import PostalMime from "postal-mime";
import { Resend } from "resend";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DOMAIN = "politique-ci.com";
/**
 * Every domain whose received mail this webhook forwards, with the name shown in "… via NAME".
 * Resend webhooks are account-wide (and the plan allows only two), so mail for Ulrich's other
 * domains in the same Resend account arrives here too: prototypex.org (admin@, social@, …).
 */
const BRANDS: Record<string, string> = { [DOMAIN]: "POLITIQUE", "prototypex.org": "Prototype X" };
const domainOf = (addr: string) => addr.trim().toLowerCase().replace(/>$/, "").split("@").pop() || "";
const onDomain = (addr: string) => domainOf(addr) in BRANDS;
const bare = (addr: string) => (addr.match(/<([^>]+)>/)?.[1] || addr).trim();
const nameOf = (addr: string) => {
  const m = addr.match(/^\s*"?([^"<]*?)"?\s*</);
  return (m?.[1] || bare(addr)).replace(/["<>\r\n:]/g, "").trim().slice(0, 60);
};

/**
 * Mail sent to any address @politique-ci.com (or another domain in BRANDS) is received by Resend (MX receive.forge.rmta.net).
 * Resend posts an `email.received` webhook here and we forward the message, with its attachments,
 * to the owner's personal mailbox (MAIL_FORWARD_TO, comma-separated).
 *
 * The forward comes from the address it was sent to ("Awa via POLITIQUE <admin@politique-ci.com>")
 * and Reply-To is the original sender, so replying from Gmail (with admin@ set up as "Send mail as")
 * goes to the sender and shows admin@ as the From.
 *
 * Env: RESEND_INBOUND_API_KEY (full access: reading received mail needs more than the sending key),
 * RESEND_INBOUND_WEBHOOK_SECRET (whsec_… from the webhook), MAIL_FORWARD_TO.
 */
export async function POST(req: NextRequest) {
  const key = process.env.RESEND_INBOUND_API_KEY;
  const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET;
  const to = (process.env.MAIL_FORWARD_TO || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!key || !secret || to.length === 0) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  if (to.some(onDomain)) return NextResponse.json({ error: "forward_target_on_own_domain" }, { status: 500 }); // no loops

  const resend = new Resend(key);
  const payload = await req.text();
  let event: { type?: string; data?: { email_id?: string } };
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
  const id = event.data?.email_id;
  if (event.type !== "email.received" || !id) return NextResponse.json({ ok: true, skipped: true });

  const got = await resend.emails.receiving.get(id);
  if (got.error || !got.data) return fail("get", got.error?.message);
  const mail = got.data;

  // Body and attachments from the raw message (the API's html may inline images as data URIs).
  let text = mail.text || undefined;
  let html = mail.html || undefined;
  let attachments: { filename: string; content: string; content_type?: string; content_id?: string }[] = [];
  if (mail.raw?.download_url) {
    const res = await fetch(mail.raw.download_url, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res?.ok) return fail("raw", String(res?.status ?? "timeout"));
    const parsed = await PostalMime.parse(await res.arrayBuffer(), { attachmentEncoding: "base64" });
    text = parsed.text || text;
    html = parsed.html || html;
    attachments = parsed.attachments.map((a, i) => ({
      filename: a.filename || `piece-jointe-${i + 1}`,
      content: String(a.content),
      content_type: a.mimeType,
      content_id: a.contentId ? a.contentId.replace(/^<|>$/g, "") : undefined,
    }));
  }

  const addressedTo = [...(mail.received_for || []), ...(mail.to || []), ...(mail.cc || [])].map(bare).find(onDomain);
  const via = (addressedTo || `boite@${DOMAIN}`).toLowerCase();
  const brand = BRANDS[domainOf(via)] || BRANDS[DOMAIN];
  const sender = nameOf(mail.from) || "Expéditeur";
  const replyTo = mail.reply_to?.length ? mail.reply_to : [mail.from];

  const sent = await resend.emails.send(
    {
      from: `"${sender} via ${brand}" <${via}>`,
      to,
      replyTo,
      subject: mail.subject || "(sans objet)",
      text: text || (html ? undefined : " "),
      html,
      attachments: attachments.length ? attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.content_type, contentId: a.content_id })) : undefined,
      headers: { "X-Original-To": via, "X-Original-From": bare(mail.from) },
    } as Parameters<typeof resend.emails.send>[0],
    { idempotencyKey: `fwd-${id}` },
  );
  if (sent.error) return fail("send", sent.error.message);
  return NextResponse.json({ ok: true, id: sent.data?.id });
}

function fail(step: string, message?: string) {
  console.error(`[mail/inbound] ${step} failed`, message);
  return NextResponse.json({ error: `${step}: ${message || "unknown"}` }, { status: 500 }); // Resend retries the webhook.
}
