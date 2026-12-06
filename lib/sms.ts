// Phone log-in codes. Supabase creates and checks the code; its "Send SMS" hook calls
// /api/auth/sms-hook, and this file delivers the code: WhatsApp first (most Ivorians use
// it, and it is cheaper), then SMS through Orange or Twilio. Server only: never import
// this from a client component or a "use server" export.
//
// Environment (each provider is optional; at least one must be set):
//   PHONE_LOGIN=on                     show the phone option and accept phone codes
//   SEND_SMS_HOOK_SECRET=v1,whsec_…    the secret Supabase shows for the hook
//   WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TEMPLATE (an approved
//     "authentication" template with a copy-code button), WHATSAPP_TEMPLATE_LANG (default fr)
//   ORANGE_SMS_CLIENT_ID, ORANGE_SMS_CLIENT_SECRET, ORANGE_SMS_SENDER (+225…),
//     ORANGE_SMS_SENDER_NAME (optional, approved by Orange)
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (or TWILIO_MESSAGING_SERVICE_SID)

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";

const env = (k: string) => process.env[k]?.trim() || "";

export const whatsappReady = () => Boolean(env("WHATSAPP_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID") && env("WHATSAPP_TEMPLATE"));
export const orangeReady = () => Boolean(env("ORANGE_SMS_CLIENT_ID") && env("ORANGE_SMS_CLIENT_SECRET") && env("ORANGE_SMS_SENDER"));
export const twilioReady = () => Boolean(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && (env("TWILIO_FROM") || env("TWILIO_MESSAGING_SERVICE_SID")));

/** The phone option shows only once it is switched on and a way to deliver codes exists. */
export const phoneLoginEnabled = () => env("PHONE_LOGIN") === "on" && Boolean(env("SEND_SMS_HOOK_SECRET")) && (whatsappReady() || orangeReady() || twilioReady());

/** Same per-identifier limit as the login e-mails (auth_email_allowed, 0002): a few codes per hour. */
export async function phoneAllowed(e164: string) {
  const admin = createServiceClient();
  if (!admin) return true; // Supabase's own SMS rate limit still applies.
  const { data, error } = await admin.rpc("auth_email_allowed", { h: createHash("sha256").update(`phone:${e164}`).digest("hex") });
  return error ? true : data !== false;
}

/**
 * Standard Webhooks signature check (what Supabase Auth hooks use):
 * base64(HMAC-SHA256(secret, `${id}.${timestamp}.${body}`)), five minutes of tolerance.
 */
export function verifyHook(body: string, h: { id: string | null; timestamp: string | null; signature: string | null }, secret = env("SEND_SMS_HOOK_SECRET"), now = Date.now()) {
  if (!secret || !h.id || !h.timestamp || !h.signature) return false;
  const ts = Number(h.timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
  const key = Buffer.from(secret.replace(/^v1,/, "").replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${h.id}.${h.timestamp}.${body}`).digest();
  return h.signature.split(" ").some((part) => {
    const sig = part.startsWith("v1,") ? part.slice(3) : "";
    try {
      const got = Buffer.from(sig, "base64");
      return got.length === expected.length && timingSafeEqual(got, expected);
    } catch {
      return false;
    }
  });
}

const text = (otp: string, lang: "fr" | "en") =>
  lang === "en"
    ? `${otp} is your POLITIQUE code. It expires in 10 minutes. Never share it.`
    : `${otp} est votre code POLITIQUE. Il expire dans 10 minutes. Ne le communiquez à personne.`;

async function viaWhatsApp(e164: string, otp: string, signal: AbortSignal) {
  const res = await fetch(`https://graph.facebook.com/v21.0/${env("WHATSAPP_PHONE_NUMBER_ID")}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env("WHATSAPP_TOKEN")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: e164.replace(/^\+/, ""),
      type: "template",
      template: {
        name: env("WHATSAPP_TEMPLATE"),
        language: { code: env("WHATSAPP_TEMPLATE_LANG") || "fr" },
        components: [
          { type: "body", parameters: [{ type: "text", text: otp }] },
          { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: otp }] },
        ],
      },
    }),
    signal,
  });
  return res.ok;
}

async function viaOrange(e164: string, otp: string, lang: "fr" | "en", signal: AbortSignal) {
  const basic = Buffer.from(`${env("ORANGE_SMS_CLIENT_ID")}:${env("ORANGE_SMS_CLIENT_SECRET")}`).toString("base64");
  const tok = await fetch("https://api.orange.com/oauth/v3/token", {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: "grant_type=client_credentials",
    signal,
  });
  if (!tok.ok) return false;
  const { access_token } = (await tok.json()) as { access_token?: string };
  if (!access_token) return false;
  const sender = `tel:${env("ORANGE_SMS_SENDER")}`;
  const res = await fetch(`https://api.orange.com/smsmessaging/v1/outbound/${encodeURIComponent(sender)}/requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      outboundSMSMessageRequest: {
        address: `tel:${e164}`,
        senderAddress: sender,
        ...(env("ORANGE_SMS_SENDER_NAME") ? { senderName: env("ORANGE_SMS_SENDER_NAME") } : {}),
        outboundSMSTextMessage: { message: text(otp, lang) },
      },
    }),
    signal,
  });
  return res.ok;
}

async function viaTwilio(e164: string, otp: string, lang: "fr" | "en", signal: AbortSignal) {
  const sid = env("TWILIO_ACCOUNT_SID");
  const form = new URLSearchParams({ To: e164, Body: text(otp, lang) });
  if (env("TWILIO_MESSAGING_SERVICE_SID")) form.set("MessagingServiceSid", env("TWILIO_MESSAGING_SERVICE_SID"));
  else form.set("From", env("TWILIO_FROM"));
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${env("TWILIO_AUTH_TOKEN")}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
    signal,
  });
  return res.ok;
}

/** Tries each configured way in turn; true once one accepted the message. */
export async function deliverOtp(e164: string, otp: string, lang: "fr" | "en" = "fr"): Promise<{ ok: boolean; via?: string }> {
  const ways: [string, (signal: AbortSignal) => Promise<boolean>][] = [];
  if (whatsappReady()) ways.push(["whatsapp", (sig) => viaWhatsApp(e164, otp, sig)]);
  // Orange covers Ivorian numbers best; Twilio reaches numbers abroad.
  if (orangeReady() && e164.startsWith("+225")) ways.push(["orange", (sig) => viaOrange(e164, otp, lang, sig)]);
  if (twilioReady()) ways.push(["twilio", (sig) => viaTwilio(e164, otp, lang, sig)]);
  // Supabase gives the hook about 5 seconds in all. Each way gets what is left minus 1.2 s kept
  // for each way after it, so a slow first provider still leaves time to try the next one.
  const deadline = Date.now() + 4500;
  for (let i = 0; i < ways.length; i++) {
    const [via, send] = ways[i];
    const left = deadline - Date.now();
    if (left < 400) break;
    try {
      if (await send(AbortSignal.timeout(Math.max(1200, left - 1200 * (ways.length - i - 1))))) return { ok: true, via };
    } catch (e) {
      console.error("otp delivery failed", via, (e as Error).message);
    }
  }
  return { ok: false };
}
