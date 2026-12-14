"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ACT_COOKIE, ACT_MAX_AGE, isOfficeId, type OfficeRole } from "@/lib/office-acting";
import { showcaseById } from "@/lib/communes";
import type { GuideOffice } from "@/lib/guide";
import { createOwnClient, createServiceClient, getMyOffices, getSelfViewer, getViewer, type MyOffice } from "@/lib/supabase/server";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

/**
 * The office accounts' team (migration 0034). Every call is made with the member's own account
 * (createOwnClient), never as the office they may be working for: the database then knows who
 * really asks, and checks each right itself (office_manager, office_role_of).
 */

const fail = (e: { message?: string } | null | undefined): Result<never> => {
  const m = e?.message ?? "";
  const known = ["forbidden", "member_not_found", "already_invited", "already_holder", "is_office_account", "team_full", "office_not_claimed", "no_invite", "not_member", "invalid_role", "invalid_name"].find((k) => m.includes(k));
  return { ok: false, error: known ?? "failed" };
};

const role = z.enum(["admin", "contributeur"]);

/**
 * Switches the app to an office account the member works for, or back to their own (null). The
 * page is then loaded again from scratch (the browser's database client reads the cookie once).
 */
export async function switchAccount(officialId: string | null): Promise<Result> {
  const me = await getSelfViewer();
  if (!me) return { ok: false, error: "unauthenticated" };
  const store = await cookies();
  if (officialId === null) {
    store.delete(ACT_COOKIE);
    return { ok: true };
  }
  if (!isOfficeId(officialId)) return { ok: false, error: "invalid" };
  const { data, error } = await (await createOwnClient()).rpc("my_offices");
  if (error) return fail(error);
  const mine = ((data ?? []) as { official_id: string; accepted: boolean }[]).find((o) => o.official_id === officialId && o.accepted);
  if (!mine) return { ok: false, error: "forbidden" };
  // Read by the browser's database client too, so not httpOnly. It names an office, nothing more:
  // the database decides on every request whether this member may act for it.
  store.set(ACT_COOKIE, officialId, { path: "/", maxAge: ACT_MAX_AGE, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  return { ok: true };
}

export async function inviteOfficeMember(officialId: string, handle: string, memberRole: OfficeRole): Promise<Result> {
  if (!isOfficeId(officialId) || !role.safeParse(memberRole).success) return { ok: false, error: "invalid" };
  const h = handle.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{2,30}$/.test(h)) return { ok: false, error: "member_not_found" };
  const { error } = await (await createOwnClient()).rpc("invite_office_member", { oid: officialId, member_handle: h, member_role: memberRole });
  if (error) return fail(error);
  revalidatePath("/parametres");
  return { ok: true };
}

export async function answerOfficeInvite(officialId: string, accept: boolean): Promise<Result> {
  if (!isOfficeId(officialId)) return { ok: false, error: "invalid" };
  const { error } = await (await createOwnClient()).rpc("answer_office_invite", { oid: officialId, accept });
  if (error) return fail(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setOfficeMemberRole(officialId: string, memberId: string, memberRole: OfficeRole): Promise<Result> {
  if (!isOfficeId(officialId) || !isOfficeId(memberId) || !role.safeParse(memberRole).success) return { ok: false, error: "invalid" };
  const { error } = await (await createOwnClient()).rpc("set_office_member_role", { oid: officialId, member: memberId, member_role: memberRole });
  if (error) return fail(error);
  revalidatePath("/parametres");
  return { ok: true };
}

/** Removes a member from the team, or leaves it (memberId = the member themself). */
export async function removeOfficeMember(officialId: string, memberId: string | "self"): Promise<Result> {
  const me = await getSelfViewer();
  if (memberId === "self" && me) memberId = me.id;
  if (!isOfficeId(officialId) || !isOfficeId(memberId)) return { ok: false, error: "invalid" };
  const { error } = await (await createOwnClient()).rpc("remove_office_member", { oid: officialId, member: memberId });
  if (error) return fail(error);
  // Leaving the office one is working for: back to one's own account.
  if (me?.id === memberId) {
    const store = await cookies();
    if (store.get(ACT_COOKIE)?.value === officialId) store.delete(ACT_COOKIE);
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

const handoverSchema = z.object({
  officialId: z.string().uuid(),
  holder: z.string().trim().min(3).max(120),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  email: z.string().trim().toLowerCase().email().max(200).or(z.literal("")),
});

/**
 * Hands an office over to its next holder (owner and admins, /admin): the previous holder's posts
 * are archived under their term, the team and personal link are cleared, every device signed in
 * to the office is signed out (handover_office). Then, when an e-mail is given, the office's
 * login moves to the new holder's address (the town hall's), so the next sign-in code goes there.
 */
export async function handoverOffice(input: z.infer<typeof handoverSchema>): Promise<Result<{ term: string | null; emailMoved: boolean }>> {
  const viewer = await getViewer();
  if (!viewer || viewer.acting || !(viewer.is_admin || viewer.is_owner)) return { ok: false, error: "forbidden" };
  const v = handoverSchema.safeParse(input);
  if (!v.success) return { ok: false, error: "invalid" };
  const supabase = await createOwnClient();
  const { data: office } = await supabase.from("officials").select("profile_id").eq("id", v.data.officialId).maybeSingle();
  const { data: term, error } = await supabase.rpc("handover_office", { oid: v.data.officialId, new_holder: v.data.holder, new_term_start: v.data.start });
  if (error) return fail(error);
  let emailMoved = false;
  const profileId = (office as { profile_id: string | null } | null)?.profile_id;
  if (v.data.email && profileId) {
    const admin = createServiceClient();
    if (admin) {
      const { error: e } = await admin.auth.admin.updateUserById(profileId, { email: v.data.email, email_confirm: true });
      emailMoved = !e;
      if (e) console.warn("handover-email", e.message);
    }
  }
  revalidatePath("/", "layout");
  return { ok: true, data: { term: (term as string | null) ?? null, emailMoved } };
}

/** The offices this member works for or is invited to, for the menu's account switcher (asked when it opens). */
export async function loadMyOffices(): Promise<MyOffice[]> {
  return getMyOffices();
}

/**
 * The offices this account has a tour for (app/components/guide): the office account itself (its
 * own login), the holder's linked personal account, and the team members who accepted. Asked once
 * per opening of the app, by the guides only.
 */
export async function guideOffices(): Promise<GuideOffice[]> {
  const me = await getSelfViewer();
  if (!me) return [];
  const own = await createOwnClient();
  const [logins, offices] = await Promise.all([
    own.from("officials").select("id, title, full_name, mandate, commune_id").eq("profile_id", me.id).eq("vacant", false),
    getMyOffices(),
  ]);
  const slug = (mandate: string, commune: number | null) => (mandate === "maire" && commune ? showcaseById.get(commune)?.slug ?? null : null);
  return [
    ...((logins.data ?? []) as { id: string; title: string | null; full_name: string; mandate: string; commune_id: number | null }[]).map((o) => ({
      officialId: o.id,
      title: o.title || o.full_name,
      name: me.display_name,
      handle: me.handle,
      role: "login" as const,
      slug: slug(o.mandate, o.commune_id),
    })),
    ...offices.filter((o) => o.accepted).map((o) => ({
      officialId: o.official_id,
      title: o.title || o.display_name,
      name: o.display_name,
      handle: o.handle,
      role: o.role,
      slug: slug(o.mandate, o.commune_id),
    })),
  ];
}
