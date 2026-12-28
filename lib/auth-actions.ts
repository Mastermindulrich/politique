"use server";

import { cookies, headers } from "next/headers";
import { z } from "zod";
import { departmentById, communeById, regionById } from "@/lib/ci-geo";
import { createClient, createServiceClient, supabaseConfigured } from "@/lib/supabase/server";
import { ownMailer, reviewLogin, reviewOtp, sameCode, sendCode } from "@/lib/auth-email";
import { getSettings } from "@/lib/settings";
import { cleanName, nameOk } from "@/lib/names";
import { normalizePhone } from "@/lib/phone";
import { phoneAllowed, phoneLoginEnabled } from "@/lib/sms";
import { ageOf, MIN_AGE, TOO_YOUNG_COOKIE } from "@/lib/age";
import { clientNetwork, withinLimits } from "@/lib/rate-limit";

type Result = { ok: true } | { ok: false; error: "invalid" | "closed" | "handle_taken" | "no_account" | "rate" | "code" | "config" | "failed" | "too_young" };

const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

/**
 * Asking for a code: 20 in ten minutes and 120 a day from one network address, on top of the
 * limit per e-mail address (lib/auth-email.ts) and per phone number (lib/sms.ts). Generous enough
 * for a whole neighbourhood behind one mobile-network address, far too low for a script.
 */
async function mayAskForCode() {
  const net = await clientNetwork();
  return withinLimits(["code-net", net, 20, 600], ["code-net-day", net, 120, 86_400]);
}

/**
 * Typing a code: 40 tries in ten minutes from one network address; 30 in ten minutes and 200 a
 * day for one e-mail address or phone number, wherever the tries come from. A six-digit code
 * cannot be guessed inside those numbers, and that includes the app-store review account's
 * fixed code.
 */
async function mayTryCode(identifier: string) {
  const net = await clientNetwork();
  const id = identifier.trim().toLowerCase();
  return withinLimits(["verify-net", net, 40, 600], ["verify-id", id, 30, 600], ["verify-id-day", id, 200, 86_400]);
}

async function confirmUrl() {
  const h = await headers();
  const origin = h.get("origin") || (h.get("host") ? `https://${h.get("host")}` : process.env.SITE_URL || "");
  return `${origin}${base}/auth/confirm`;
}

const signupSchema = z.object({
  /** One of the two: an e-mail address, or a phone number (when phone log-in is on). */
  email: z.string().email().max(200).optional().or(z.literal("").transform(() => undefined)),
  phone: z.string().max(30).optional(),
  display_name: z.string().transform(cleanName).refine(nameOk),
  handle: z.string().regex(/^[a-z0-9_]{3,20}$/),
  lang: z.enum(["fr", "en"]),
  /** Private: goes to private_profiles when the account is made, never to the sign-up metadata. */
  birth_date: z.string().refine((d) => ageOf(d) !== null),
  vote_region_id: z.number().int(),
  vote_department_id: z.number().int(),
  vote_commune_id: z.number().int().nullable(),
  vote_locality: z.string().max(100),
  is_registered_voter: z.boolean(),
});

/** Step 1 of sign-up: store the identity and the private voting place as sign-up metadata, then email a code. */
export async function requestSignupCode(input: z.infer<typeof signupSchema>): Promise<Result> {
  if (!supabaseConfigured) return { ok: false, error: "config" };
  // Before any code is sent: nothing is kept about somebody under 16, and going back to type
  // another date does not work for a day (as X does). Read first: the form stops at the birth date,
  // with the rest still empty.
  const store = await cookies();
  if (store.has(TOO_YOUNG_COOKIE)) return { ok: false, error: "too_young" };
  const age = typeof input?.birth_date === "string" ? ageOf(input.birth_date) : null;
  if (age !== null && age < MIN_AGE) {
    store.set(TOO_YOUNG_COOKIE, "1", { path: "/", maxAge: 86_400, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    return { ok: false, error: "too_young" };
  }
  const p = signupSchema.safeParse(input);
  if (!p.success) return { ok: false, error: "invalid" };
  const d = p.data;
  // The three levels must agree with each other.
  const dep = departmentById.get(d.vote_department_id);
  const com = d.vote_commune_id ? communeById.get(d.vote_commune_id) : null;
  if (!regionById.has(d.vote_region_id) || !dep || dep.regionId !== d.vote_region_id) return { ok: false, error: "invalid" };
  if (d.vote_commune_id && (!com || com.departmentId !== d.vote_department_id)) return { ok: false, error: "invalid" };

  // The owner can close sign-ups from the control center; join_politique() enforces it too.
  const settings = await getSettings();
  if (!settings.signups_open || settings.maintenance) return { ok: false, error: "closed" };

  const phone = d.phone ? normalizePhone(d.phone) : null;
  if (d.phone && (!phone || !phoneLoginEnabled())) return { ok: false, error: "invalid" };
  if (!phone && !d.email) return { ok: false, error: "invalid" };
  if (!(await mayAskForCode())) return { ok: false, error: "rate" };

  const supabase = await createClient();
  const { data: free } = await supabase.rpc("handle_available", { h: d.handle });
  if (free === false) return { ok: false, error: "handle_taken" };

  const meta = {
    app: "politique",
    handle: d.handle,
    display_name: d.display_name,
    lang: d.lang,
    vote_region_id: String(d.vote_region_id),
    vote_department_id: String(d.vote_department_id),
    vote_commune_id: d.vote_commune_id ? String(d.vote_commune_id) : "",
    vote_locality: d.vote_locality.trim(),
    is_registered_voter: d.is_registered_voter,
  };
  if (phone) {
    if (!(await phoneAllowed(phone))) return { ok: false, error: "rate" };
    const { error } = await supabase.auth.signInWithOtp({ phone, options: { shouldCreateUser: true, data: meta, channel: "sms" } });
    if (error) return { ok: false, error: error.status === 429 ? "rate" : "failed" };
    return { ok: true };
  }
  const email = d.email!;
  if (ownMailer()) {
    const sent = await sendCode(email.toLowerCase(), "signup", d.lang, meta);
    return sent === "sent" ? { ok: true } : { ok: false, error: sent === "rate" ? "rate" : "failed" };
  }

  const { error } = await supabase.auth.signInWithOtp({
    email: email.toLowerCase(),
    options: {
      shouldCreateUser: true,
      emailRedirectTo: await confirmUrl(),
      // Read once by the handle_new_user trigger. The voting place lands in private_profiles only.
      // Only used when the email is new to the project; join_politique() in verifyCode covers
      // people who already have an account on the other site sharing this auth project.
      data: meta,
    },
  });
  if (error) return { ok: false, error: error.status === 429 ? "rate" : "failed" };
  return { ok: true };
}

/** Log-in: email a code to an existing account. */
export async function requestLoginCode(email: string, lang: "fr" | "en" = "fr"): Promise<Result> {
  if (!supabaseConfigured) return { ok: false, error: "config" };
  const p = z.string().email().max(200).safeParse(email);
  if (!p.success) return { ok: false, error: "invalid" };
  if (!(await mayAskForCode())) return { ok: false, error: "rate" };
  if (ownMailer()) {
    const sent = await sendCode(p.data.toLowerCase(), "login", lang === "en" ? "en" : "fr");
    return sent === "sent" ? { ok: true } : { ok: false, error: sent };
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ email: p.data.toLowerCase(), options: { shouldCreateUser: false, emailRedirectTo: await confirmUrl() } });
  if (error) {
    if (error.status === 429) return { ok: false, error: "rate" };
    if (/signups? not allowed|not found/i.test(error.message)) return { ok: false, error: "no_account" };
    return { ok: false, error: "failed" };
  }
  return { ok: true };
}

/** Log-in by phone: a code by WhatsApp or SMS to an existing account. */
export async function requestPhoneLoginCode(input: string): Promise<Result> {
  if (!supabaseConfigured || !phoneLoginEnabled()) return { ok: false, error: "config" };
  const phone = normalizePhone(input);
  if (!phone) return { ok: false, error: "invalid" };
  if (!(await mayAskForCode()) || !(await phoneAllowed(phone))) return { ok: false, error: "rate" };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({ phone, options: { shouldCreateUser: false, channel: "sms" } });
  if (error) {
    if (error.status === 429) return { ok: false, error: "rate" };
    if (/signups? not allowed|not found/i.test(error.message)) return { ok: false, error: "no_account" };
    return { ok: false, error: "failed" };
  }
  return { ok: true };
}

/** Exchange the code (sent by e-mail, or by WhatsApp/SMS to a phone) for a session cookie, then join POLITIQUE if needed. */
export async function verifyCode(email: string, token: string, signup?: z.infer<typeof signupSchema>): Promise<Result> {
  if (!supabaseConfigured) return { ok: false, error: "config" };
  const code = token.replace(/\s+/g, "");
  if (!/^\d{6,8}$/.test(code)) return { ok: false, error: "code" };
  if (typeof email !== "string" || email.length > 200) return { ok: false, error: "code" };
  const phone = !email.includes("@") ? normalizePhone(email) : null;
  if (!(await mayTryCode(phone ?? email))) return { ok: false, error: "rate" };
  const supabase = await createClient();
  if (phone) {
    const { error } = await supabase.auth.verifyOtp({ phone, token: code, type: "sms" });
    if (error) return { ok: false, error: "code" };
    return joinAfterVerify(supabase, signup);
  }
  // App-store review account: its fixed code is swapped for a fresh one-time code.
  const fixed = reviewLogin(email);
  let otp = code;
  if (fixed) {
    if (!sameCode(code, fixed)) return { ok: false, error: "code" };
    const fresh = await reviewOtp(email.toLowerCase());
    if (!fresh) return { ok: false, error: "failed" };
    otp = fresh;
  }
  const { data, error } = await supabase.auth.verifyOtp({ email: email.toLowerCase(), token: otp, type: "email" });
  if (error) return { ok: false, error: "code" };
  const joined = await joinAfterVerify(supabase, signup);
  if (fixed && data.user) await welcomeReviewer(data.user.id);
  return joined;
}

/**
 * The App Store / Play review account (Ulrich, 2026-12-06): reviewers read English, and should see
 * the whole app. Each sign-in puts the account back in English and leaves a note for the page
 * (cookie guide-review) to offer the guided tour and the what's-new stories again, on its next
 * four sign-ins, unless the reviewer chose "Ne plus afficher" (app/components/guide/guides.tsx).
 */
async function welcomeReviewer(id: string) {
  const admin = createServiceClient();
  await admin?.from("profiles").update({ lang: "en" }).eq("id", id);
  const store = await cookies();
  const year = 60 * 60 * 24 * 365;
  store.set("lang", "en", { path: "/", maxAge: year, sameSite: "lax" });
  store.set("guide-review", "1", { path: "/", maxAge: 60 * 60 * 24, sameSite: "lax" });
}

async function joinAfterVerify(supabase: Awaited<ReturnType<typeof createClient>>, signup?: z.infer<typeof signupSchema>): Promise<Result> {
  const s = signup ? signupSchema.safeParse(signup) : null;
  const meta = s?.success
    ? {
        handle: s.data.handle,
        display_name: s.data.display_name,
        lang: s.data.lang,
        birth_date: s.data.birth_date,
        vote_region_id: String(s.data.vote_region_id),
        vote_department_id: String(s.data.vote_department_id),
        vote_commune_id: s.data.vote_commune_id ? String(s.data.vote_commune_id) : "",
        vote_locality: s.data.vote_locality.trim(),
        is_registered_voter: s.data.is_registered_voter,
      }
    : null;
  // No-op for existing members. Without meta, the function reads the sign-up metadata itself.
  const { error } = await supabase.rpc("join_politique", { meta });
  if (error?.message.includes("too_young")) {
    // The form refuses this before sending a code: only a request made by hand gets here.
    await supabase.auth.signOut().catch(() => undefined);
    return { ok: false, error: "too_young" };
  }
  return { ok: true };
}

/** Settings: add (or change) the phone number used to log in. Supabase sends a code to it. */
export async function requestPhoneLink(input: string): Promise<Result> {
  if (!supabaseConfigured || !phoneLoginEnabled()) return { ok: false, error: "config" };
  const phone = normalizePhone(input);
  if (!phone) return { ok: false, error: "invalid" };
  if (!(await mayAskForCode()) || !(await phoneAllowed(phone))) return { ok: false, error: "rate" };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { ok: false, error: "failed" };
  const { error } = await supabase.auth.updateUser({ phone });
  if (error) return { ok: false, error: error.status === 429 ? "rate" : /already|registered|exists/i.test(error.message) ? "handle_taken" : "failed" };
  return { ok: true };
}

/** Settings: confirm the new phone number with the code it received. */
export async function confirmPhoneLink(input: string, token: string): Promise<Result> {
  if (!supabaseConfigured) return { ok: false, error: "config" };
  const phone = normalizePhone(input);
  const code = token.replace(/\s+/g, "");
  if (!phone || !/^\d{6,8}$/.test(code)) return { ok: false, error: "code" };
  if (!(await mayTryCode(phone))) return { ok: false, error: "rate" };
  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ phone, token: code, type: "phone_change" });
  return error ? { ok: false, error: "code" } : { ok: true };
}
