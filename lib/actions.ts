"use server";

import { revokeApple } from "@/lib/apple-revoke";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { messageIdFor, postIdFor, TAKEN } from "@/lib/app-messages";
import { answerSummons, summons } from "@/lib/assistant";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { createClient, createOwnClient, createServiceClient, getSelfViewer, getViewer, getViewerNotActing } from "@/lib/supabase/server";
import { ACT_COOKIE } from "@/lib/office-acting";
import { DM_MAX_FILES } from "@/lib/dm-media";
import { stickerFile } from "@/lib/stickers";
import { attachLink } from "@/lib/social-actions";
import { endLiveOfPost } from "@/lib/live-server";
import { ageOf, MIN_AGE, TOO_YOUNG_COOKIE } from "@/lib/age";
import { cleanName, nameOk } from "@/lib/names";
import { cleanWebsite, isSiteMedia } from "@/lib/site-media";
import type { DmMedia, DmPolicy, Media } from "@/lib/types";

/** What a follow button shows. */
export type FollowState = "none" | "requested" | "following";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

/** An id from the page is checked before it reaches a query (a filter string, above all). */
const isId = (v: unknown): v is string => typeof v === "string" && z.string().uuid().safeParse(v).success;

async function viewerOrFail() {
  const viewer = await getViewer();
  if (!viewer) throw new Error("unauthenticated");
  return viewer;
}

// ---------------------------------------------------------------------------
// Posts
// ---------------------------------------------------------------------------
// Photos and videos of a post are files of our own storage (lib/site-media.ts), never an address elsewhere.
const mediaSchema = z.array(
  z.object({ type: z.enum(["image", "video"]), url: z.string().refine((u) => isSiteMedia(u)), alt: z.string().max(400).optional(), width: z.number().optional(), height: z.number().optional(), duration: z.number().optional(), poster: z.string().refine((u) => isSiteMedia(u)).optional(), thumbhash: z.string().max(64).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional() }),
).max(4);

const postSchema = z.object({
  text: z.string().max(1000),
  parentId: z.string().uuid().nullable().optional(),
  quotedId: z.string().uuid().nullable().optional(),
  media: mediaSchema.optional(),
  communeId: z.number().int().nullable().optional(),
  poll: z.object({ options: z.array(z.string().min(1).max(40)).min(2).max(4), days: z.number().int().min(1).max(7) }).nullable().optional(),
  visibility: z.enum(["public", "followers"]).optional(),
  /** The link card the composer already fetched (signed by the server), or noLink when the author removed it. */
  link: z.object({ preview: z.object({ url: z.string(), title: z.string(), description: z.string().optional(), image: z.string().optional(), site: z.string() }), sig: z.string() }).nullable().optional(),
  noLink: z.boolean().optional(),
  /** Who may reply, on a post that starts a conversation (0022_conversation_controls.sql). */
  replyPolicy: z.enum(["everyone", "following", "mentioned", "nobody"]).optional(),
  /** The photos or video need a warning, and are kept from members under 18 (0036). */
  sensitive: z.boolean().optional(),
  /** The name this post got on the phone (lib/send-key.ts): a second try is the same post. */
  key: z.string().uuid().optional(),
});

export async function createPost(input: z.infer<typeof postSchema>): Promise<Result<{ id: string }>> {
  const viewer = await viewerOrFail();
  const parsed = postSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { text, parentId, quotedId, media, communeId, poll, visibility, link, noLink, replyPolicy, sensitive, key } = parsed.data;
  if (!text.trim() && !(media && media.length)) return { ok: false, error: "empty" };
  // …uploaded by the author, into their own folder.
  if (media?.some((m) => !isSiteMedia(m.url, viewer.id) || (m.poster !== undefined && !isSiteMedia(m.poster, viewer.id)))) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const kind = parentId ? "reply" : quotedId ? "quote" : "post";
  const mine = postIdFor(viewer.id, key);
  const { data, error } = await supabase
    .from("posts")
    .insert({ ...(mine ? { id: mine } : {}), author_id: viewer.id, kind, text: text.trim(), parent_id: parentId ?? null, quoted_id: quotedId ?? null, media: (media ?? []) as Media[], commune_id: communeId ?? null, visibility: visibility ?? "public", lang: viewer.lang, ...(replyPolicy && replyPolicy !== "everyone" && !parentId ? { reply_policy: replyPolicy } : {}), ...(sensitive && media?.length ? { sensitive: true } : {}) })
    .select("id")
    .single();
  if (mine && error) {
    // Already published by the first try, whose answer was lost. The database may say so by the id
    // (TAKEN) or, sooner, by its "same words twice" rule: the post itself settles it.
    const { data: there } = await supabase.from("posts").select("id").eq("id", mine).eq("author_id", viewer.id).is("deleted_at", null).maybeSingle();
    if (there) return { ok: true, data: { id: mine } };
  }
  if (error || !data) return { ok: false, error: error?.message ?? "insert" };
  if (poll) {
    const ends = new Date(Date.now() + poll.days * 86400_000).toISOString();
    const { error: pollError } = await supabase.from("polls").insert({ post_id: data.id, options: poll.options, ends_at: ends });
    // A poll that did not save leaves no half post behind: the author keeps the text and tries again.
    if (pollError) {
      await supabase.from("posts").update({ deleted_at: new Date().toISOString() }).eq("id", data.id).eq("author_id", viewer.id);
      return { ok: false, error: pollError.message };
    }
  }
  if (!noLink && !(media && media.length) && !poll && !quotedId) await attachLink(data.id, text, link).catch(() => undefined);
  // @politique was called: it answers in the thread once the response is sent.
  if (summons(text)) after(() => answerSummons(data.id));
  revalidatePath("/accueil");
  if (parentId) revalidatePath(`/p/${parentId}`);
  return { ok: true, data: { id: data.id } };
}

export async function deletePost(id: string): Promise<Result> {
  const viewer = await viewerOrFail();
  const supabase = await createClient();
  const { error } = await supabase.from("posts").update({ deleted_at: new Date().toISOString() }).eq("id", id).eq("author_id", viewer.id);
  if (error) return { ok: false, error: error.message };
  // A post that announced a live still on air takes the live with it.
  await endLiveOfPost(id).catch(() => undefined);
  revalidatePath("/accueil");
  return { ok: true };
}

async function toggle(table: "likes" | "reposts" | "bookmarks", postId: string, on: boolean): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!isId(postId)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = on
    ? await supabase.from(table).insert({ user_id: viewer.id, post_id: postId })
    : await supabase.from(table).delete().eq("user_id", viewer.id).eq("post_id", postId);
  if (error && !error.message.includes("duplicate")) return { ok: false, error: error.message };
  return { ok: true };
}
export async function toggleLike(postId: string, on: boolean): Promise<Result> {
  return toggle("likes", postId, on);
}
export async function toggleRepost(postId: string, on: boolean): Promise<Result> {
  return toggle("reposts", postId, on);
}
export async function toggleBookmark(postId: string, on: boolean): Promise<Result> {
  return toggle("bookmarks", postId, on);
}

export async function votePoll(postId: string, optionIdx: number): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!isId(postId) || !Number.isInteger(optionIdx) || optionIdx < 0 || optionIdx > 3) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("poll_votes").insert({ post_id: postId, user_id: viewer.id, option_idx: optionIdx });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------
/** Answers where things stand: a protected account is asked first ("requested", 0036). */
export async function toggleFollow(userId: string, on: boolean): Promise<Result<FollowState>> {
  const viewer = await viewerOrFail();
  if (!isId(userId) || userId === viewer.id) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = on
    ? await supabase.from("follows").insert({ follower_id: viewer.id, followee_id: userId })
    : await supabase.from("follows").delete().eq("follower_id", viewer.id).eq("followee_id", userId);
  if (error && !error.message.includes("duplicate")) return { ok: false, error: error.message };
  if (!on) {
    await supabase.from("follow_requests").delete().eq("follower_id", viewer.id).eq("followee_id", userId);
    return { ok: true, data: "none" };
  }
  const { data: asked } = await supabase.from("follow_requests").select("follower_id").eq("follower_id", viewer.id).eq("followee_id", userId).maybeSingle();
  return { ok: true, data: asked ? "requested" : "following" };
}
export async function toggleBlock(userId: string, on: boolean): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!isId(userId) || userId === viewer.id) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  if (on) {
    await supabase.from("follows").delete().or(`and(follower_id.eq.${viewer.id},followee_id.eq.${userId}),and(follower_id.eq.${userId},followee_id.eq.${viewer.id})`);
  }
  const { error } = on
    ? await supabase.from("blocks").insert({ blocker_id: viewer.id, blocked_id: userId })
    : await supabase.from("blocks").delete().eq("blocker_id", viewer.id).eq("blocked_id", userId);
  if (error && !error.message.includes("duplicate")) return { ok: false, error: error.message };
  return { ok: true };
}
export async function toggleMute(userId: string, on: boolean): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!isId(userId) || userId === viewer.id) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = on
    ? await supabase.from("mutes").insert({ muter_id: viewer.id, muted_id: userId })
    : await supabase.from("mutes").delete().eq("muter_id", viewer.id).eq("muted_id", userId);
  if (error && !error.message.includes("duplicate")) return { ok: false, error: error.message };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
const reportSchema = z.object({
  postId: z.string().uuid().optional(),
  profileId: z.string().uuid().optional(),
  messageId: z.string().uuid().optional(),
  reason: z.enum(["haine", "harcelement", "desinformation", "spam", "violence", "usurpation", "contenu_adulte", "moins_de_16", "autre"]),
  details: z.string().max(1000).optional(),
});
export async function submitReport(input: z.infer<typeof reportSchema>): Promise<Result> {
  const viewer = await viewerOrFail();
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("reports").insert({ reporter_id: viewer.id, post_id: parsed.data.postId ?? null, profile_id: parsed.data.profileId ?? null, message_id: parsed.data.messageId ?? null, reason: parsed.data.reason, details: parsed.data.details ?? null });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Protected posts, follow requests, who can write (0036)
// ---------------------------------------------------------------------------
export async function setProtected(on: boolean): Promise<Result> {
  const viewer = await viewerOrFail();
  if (viewer.acting || viewer.account_type !== "citoyen") return { ok: false, error: "public_role" };
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ protected: Boolean(on) }).eq("id", viewer.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setDmPolicy(policy: DmPolicy): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!["everyone", "following", "nobody"].includes(policy)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("private_profiles").update({ dm_policy: policy }).eq("user_id", viewer.id).select("dm_policy").maybeSingle();
  if (error) return { ok: false, error: error.message };
  // The database keeps "everyone" for adults.
  if ((data as { dm_policy: string } | null)?.dm_policy !== policy) return { ok: false, error: "not_allowed" };
  revalidatePath("/parametres");
  return { ok: true };
}

export async function answerFollowRequest(followerId: string, accept: boolean): Promise<Result> {
  await viewerOrFail();
  if (!isId(followerId)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("answer_follow_request", { follower: followerId, accept: Boolean(accept) });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/abonnes/demandes");
  return { ok: true };
}

export async function removeFollower(followerId: string): Promise<Result> {
  await viewerOrFail();
  if (!isId(followerId)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_follower", { follower: followerId });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function setPostSensitive(postId: string, on: boolean): Promise<Result> {
  await viewerOrFail();
  if (!isId(postId)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_post_sensitive", { pid: postId, mark: Boolean(on) });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/p/${postId}`);
  return { ok: true };
}

/**
 * The birth date of an account that has not given one (Google and Apple sign-ins, a phone that
 * says "under 18"), once. Under 16, an account made in the last day is deleted on the spot with
 * everything in it; an older one is closed (the app then offers deletion or support).
 */
export async function submitBirthDate(date: string): Promise<Result<"adult" | "teen" | "too_young">> {
  const viewer = await getViewerNotActing();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  const age = ageOf(String(date ?? ""));
  if (age === null) return { ok: false, error: "invalid_date" };
  const store = await cookies();
  const fresh = Date.now() - Date.parse(viewer.created_at) < 86_400_000 && !viewer.is_owner;
  // Refused a moment ago on this phone: typing another date does not open the door.
  if (fresh && store.has(TOO_YOUNG_COOKIE)) return { ok: true, data: "too_young" };
  if (age < MIN_AGE) store.set(TOO_YOUNG_COOKIE, "1", { path: "/", maxAge: 86_400, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  if (age < MIN_AGE && fresh) {
    const admin = createServiceClient();
    if (admin && !(await eraseMember(admin, viewer.id)).error) {
      await signOutHere();
      // The sign-up page keeps its door closed while the cookie lasts, and says why.
      redirect("/inscription");
    }
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_birth_date", { d: date });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true, data: data === "already" ? "adult" : (data as "adult" | "teen" | "too_young") };
}

// ---------------------------------------------------------------------------
// Profile & settings
// ---------------------------------------------------------------------------
const profileSchema = z.object({
  display_name: z.string().transform(cleanName).refine(nameOk),
  handle: z.string().regex(/^[a-z0-9_]{3,20}$/),
  bio: z.string().max(240).nullable(),
  website: z.string().max(200).nullable(),
  avatar_url: z.string().url().nullable().optional(),
  banner_url: z.string().url().nullable().optional(),
  shown_commune_id: z.number().int().nullable(),
});
/**
 * A file of the member's own folder. Working for an office account, the photos a member uploads
 * land in their own folder (storage knows the person, not the office), so that folder counts too.
 */
function ownMedia(url: string, viewer: { id: string; acting?: { by: { id: string } } }): boolean {
  return isSiteMedia(url, viewer.id) || Boolean(viewer.acting && isSiteMedia(url, viewer.acting.by.id));
}

export async function updateProfile(input: z.infer<typeof profileSchema>): Promise<Result> {
  const viewer = await viewerOrFail();
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.some((i) => i.path[0] === "display_name") ? "invalid_name" : "invalid" };
  // Photos only from the member's own folder of the media bucket (as updateProfileImage); a photo
  // that does not change is left as it is.
  const photos: [string | null | undefined, string | null][] = [[parsed.data.avatar_url, viewer.avatar_url], [parsed.data.banner_url, viewer.banner_url]];
  if (photos.some(([u, now]) => u && u !== now && !ownMedia(u, viewer))) return { ok: false, error: "invalid" };
  const website = cleanWebsite(parsed.data.website);
  if (website === false) return { ok: false, error: "invalid_website" };
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ ...parsed.data, website }).eq("id", viewer.id);
  if (error) return { ok: false, error: error.message.includes("profiles_handle_key") ? "handle_taken" : error.message.includes("reserved_name") ? "reserved_name" : error.message.includes("invalid_name") ? "invalid_name" : error.message.includes("office_profile_locked") ? "office_profile_locked" : error.message };
  revalidatePath("/parametres");
  revalidatePath(`/u/${parsed.data.handle}`);
  return { ok: true };
}

// Saves a new profile photo or banner as soon as it is uploaded, so people
// do not lose it by leaving the page without pressing "Enregistrer".
export async function updateProfileImage(kind: "avatar" | "banner", url: string): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!ownMedia(url, viewer)) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update(kind === "avatar" ? { avatar_url: url } : { banner_url: url })
    .eq("id", viewer.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/parametres");
  revalidatePath(`/u/${viewer.handle}`);
  return { ok: true };
}

const prefsSchema = z.object({ lang: z.enum(["fr", "en"]), theme: z.enum(["system", "light", "dark"]), low_data: z.boolean() });
export async function updatePrefs(input: z.infer<typeof prefsSchema>): Promise<Result> {
  // Language and theme are the person's own, also while they work for an office account.
  const viewer = await getSelfViewer();
  if (!viewer) throw new Error("unauthenticated");
  const parsed = prefsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createOwnClient();
  const { error } = await supabase.from("profiles").update(parsed.data).eq("id", viewer.id);
  if (error) return { ok: false, error: error.message };
  const store = await cookies();
  store.set("theme", parsed.data.theme, { path: "/", maxAge: 60 * 60 * 24 * 365 });
  store.set("lang", parsed.data.lang, { path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
  return { ok: true };
}

const privateSchema = z.object({
  vote_region_id: z.number().int().nullable(),
  vote_department_id: z.number().int().nullable(),
  vote_commune_id: z.number().int().nullable(),
  vote_locality: z.string().max(100).nullable(),
  is_registered_voter: z.boolean().nullable(),
});
export async function updatePrivateProfile(input: z.infer<typeof privateSchema>): Promise<Result> {
  const viewer = await viewerOrFail();
  const parsed = privateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("private_profiles").upsert({ user_id: viewer.id, ...parsed.data });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/ma-commune");
  revalidatePath("/parametres");
  return { ok: true };
}

/** The name asked of accounts that joined without one (the database clears needs_name). */
export async function setDisplayName(name: string): Promise<Result> {
  const viewer = await viewerOrFail();
  const n = cleanName(String(name ?? ""));
  if (!nameOk(n)) return { ok: false, error: "invalid_name" };
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ display_name: n }).eq("id", viewer.id);
  if (error) return { ok: false, error: error.message.includes("reserved_name") ? "reserved_name" : error.message.includes("invalid_name") ? "invalid_name" : "failed" };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function completeOnboarding(): Promise<Result> {
  const viewer = await viewerOrFail();
  const supabase = await createClient();
  await supabase.from("profiles").update({ onboarded_at: new Date().toISOString() }).eq("id", viewer.id);
  return { ok: true };
}

const verifSchema = z.object({
  requested_type: z.enum(["elu", "institution", "media"]),
  full_name: z.string().min(2).max(120),
  official_id: z.string().uuid().nullable(),
  link_kind: z.enum(["office", "personal"]).default("office"),
  organisation: z.string().max(120).nullable(),
  document_path: z.string().nullable(),
  proof_path: z.string().nullable(),
});
export async function requestVerification(input: z.infer<typeof verifSchema>): Promise<Result> {
  const viewer = await viewerOrFail();
  const parsed = verifSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("verification_requests").insert({ user_id: viewer.id, ...parsed.data });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/parametres");
  return { ok: true };
}

/**
 * Signs out everywhere; when the auth server cannot be reached, at least on this device (the
 * cookie goes). Before, a failed call kept the cookie and the person stayed signed in.
 */
async function signOutHere() {
  // Signing out also ends any work for an office account on this device.
  (await cookies()).delete(ACT_COOKIE);
  const supabase = await createOwnClient();
  const { error } = await supabase.auth.signOut().catch((e: Error) => ({ error: e }));
  if (error) await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
}

export async function signOut() {
  await signOutHere();
  redirect("/");
}

/** Permanently deletes the account. Every table cascades from auth.users. */
/**
 * The login itself (Supabase auth user) goes too, as the App Store requires, when it was created for
 * POLITIQUE and the other site sharing this Supabase project has nothing for this person (its tables
 * point at the login and would be emptied with it). "Created for POLITIQUE": the login was made at
 * most a day before the POLITIQUE profile (sign-up e-mails can take a few hours), or it carries
 * POLITIQUE's sign-up metadata. A login that existed long before (someone from the other site who
 * joined later) is kept, and only POLITIQUE's data is gone. Any failure leaves the login in place:
 * the POLITIQUE account is already deleted.
 */
async function deleteLoginIfOnlyPolitique(admin: NonNullable<ReturnType<typeof createServiceClient>>, uid: string, joinedAt: string | null) {
  try {
    const { data } = await admin.auth.admin.getUserById(uid);
    const user = data.user;
    if (!user) return;
    const tagged = (user.user_metadata as { app?: string } | undefined)?.app === "politique";
    const madeForUs = joinedAt !== null && Date.parse(joinedAt) - Date.parse(user.created_at) < 24 * 3600 * 1000;
    if (!tagged && !madeForUs) return;
    const other = admin.schema("public");
    const counts = await Promise.all(
      ["orders", "saved_projects", "lab_projects"].map((t) => other.from(t).select("user_id", { count: "exact", head: true }).eq("user_id", uid)),
    );
    if (counts.some((r) => r.error || r.count !== 0)) return;
    await admin.auth.admin.deleteUser(uid);
  } catch {}
}

/** Removes a member and everything they made here. */
async function eraseMember(admin: NonNullable<ReturnType<typeof createServiceClient>>, uid: string): Promise<{ error?: string }> {
  // The login is shared with the other site in this Supabase project, so only the
  // POLITIQUE data is removed (everything cascades from the profile).
  // Records this person created for others (directory entries, moderation decisions) stay,
  // handed to the owner, so they do not block the deletion.
  const { data: owner } = await admin.from("profiles").select("id").eq("is_owner", true).limit(1).maybeSingle();
  if (owner) await admin.rpc("detach_member", { uid: uid, heir: owner.id });
  const { data: joined } = await admin.from("profiles").select("created_at").eq("id", uid).maybeSingle();
  const { error } = await admin.from("profiles").delete().eq("id", uid);
  if (error) return { error: error.message };
  // Sign in with Apple: Apple requires the app to revoke its tokens when the account goes. Done
  // once the deletion went through (the token is kept on the login, not the profile), so a
  // deletion that fails leaves Apple sign-in working.
  const apple = await revokeApple(admin, uid);
  if (apple !== "none") console.log(`account-delete apple=${apple}`);
  await deleteLoginIfOnlyPolitique(admin, uid, (joined as { created_at: string } | null)?.created_at ?? null);
  return {};
}

export async function deleteAccount(confirmHandle: string): Promise<Result> {
  // Never the office account a member works for: only its own login can close it.
  const viewer = await getViewerNotActing();
  if (!viewer) return { ok: false, error: "unauthenticated" };
  if (confirmHandle.replace(/^@/, "").toLowerCase() !== viewer.handle.toLowerCase()) return { ok: false, error: "confirm" };
  const admin = createServiceClient();
  if (!admin) return { ok: false, error: "unavailable" };
  if (viewer.is_owner) return { ok: false, error: "owner" };
  const { error } = await eraseMember(admin, viewer.id);
  if (error) return { ok: false, error };
  await signOutHere();
  redirect("/");
}

// ---------------------------------------------------------------------------
// Ivorian features
// ---------------------------------------------------------------------------
export async function createInterpellation(input: { officialId: string; title: string; body?: string }): Promise<Result<{ id: string }>> {
  const viewer = await viewerOrFail();
  const s = z.object({ officialId: z.string().uuid(), title: z.string().min(5).max(140), body: z.string().max(2000).optional() }).safeParse(input);
  if (!s.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data: official } = await supabase.from("officials").select("full_name, profile_id").eq("id", s.data.officialId).maybeSingle();
  if (!official) return { ok: false, error: "not_found" };
  // The question is also a public post so it lives in the feed and can be replied to.
  let handle: string | null = null;
  if (official.profile_id) {
    const { data: p } = await supabase.from("profiles").select("handle").eq("id", official.profile_id).maybeSingle();
    handle = p?.handle ?? null;
  }
  const text = `${handle ? "@" + handle + " " : ""}${s.data.title}${s.data.body ? "\n\n" + s.data.body : ""}\n#Interpellation`.slice(0, 1000);
  const { data: post, error: pe } = await supabase.from("posts").insert({ author_id: viewer.id, kind: "post", text, lang: viewer.lang }).select("id").single();
  if (pe || !post) return { ok: false, error: pe?.message ?? "post" };
  const { data, error } = await supabase.from("interpellations").insert({ author_id: viewer.id, official_id: s.data.officialId, post_id: post.id, title: s.data.title, body: s.data.body ?? null }).select("id").single();
  if (error || !data) {
    // No public post left standing for a question that was not saved.
    await supabase.from("posts").update({ deleted_at: new Date().toISOString() }).eq("id", post.id).eq("author_id", viewer.id);
    return { ok: false, error: error?.message ?? "insert" };
  }
  await supabase.from("interpellation_votes").insert({ interpellation_id: data.id, user_id: viewer.id });
  revalidatePath(`/elus/${s.data.officialId}`);
  return { ok: true, data: { id: data.id } };
}

export async function toggleInterpellationVote(id: string, on: boolean): Promise<Result> {
  const viewer = await viewerOrFail();
  const supabase = await createClient();
  const { error } = on
    ? await supabase.from("interpellation_votes").insert({ interpellation_id: id, user_id: viewer.id })
    : await supabase.from("interpellation_votes").delete().eq("interpellation_id", id).eq("user_id", viewer.id);
  if (error && !error.message.includes("duplicate")) return { ok: false, error: error.message };
  return { ok: true };
}

export async function answerInterpellation(id: string, text: string): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!text.trim()) return { ok: false, error: "empty" };
  const supabase = await createClient();
  const { data: it } = await supabase.from("interpellations").select("post_id, official_id").eq("id", id).maybeSingle();
  if (!it) return { ok: false, error: "not_found" };
  const { data: post, error: pe } = await supabase.from("posts").insert({ author_id: viewer.id, kind: it.post_id ? "reply" : "post", parent_id: it.post_id, text: text.trim().slice(0, 1000), lang: viewer.lang }).select("id").single();
  if (pe || !post) return { ok: false, error: pe?.message ?? "post" };
  const { error } = await supabase.from("interpellations").update({ status: "repondue", answer_post_id: post.id }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/interpellations/${id}`);
  return { ok: true };
}

export async function closeInterpellation(id: string): Promise<Result> {
  await viewerOrFail();
  const supabase = await createClient();
  const { error } = await supabase.from("interpellations").update({ status: "classee" }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/interpellations/${id}`);
  return { ok: true };
}

const promiseSchema = z.object({ officialId: z.string().uuid(), title: z.string().min(5).max(200), description: z.string().max(2000).nullable(), source_url: z.string().url().nullable(), made_at: z.string().nullable(), due_at: z.string().nullable() });
export async function createPromise(input: z.infer<typeof promiseSchema>): Promise<Result> {
  const viewer = await viewerOrFail();
  const s = promiseSchema.safeParse(input);
  if (!s.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { officialId, ...rest } = s.data;
  const { error } = await supabase.from("promises").insert({ official_id: officialId, created_by: viewer.id, ...rest, made_at: rest.made_at || null, due_at: rest.due_at || null });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/elus/${officialId}`);
  return { ok: true };
}
export async function addPromiseUpdate(input: { promiseId: string; text: string; source_url?: string | null; new_status?: string | null }): Promise<Result> {
  const viewer = await viewerOrFail();
  const s = z.object({ promiseId: z.string().uuid(), text: z.string().min(1).max(1000), source_url: z.string().url().nullable().optional(), new_status: z.enum(["annoncee", "en_cours", "tenue", "partiellement_tenue", "non_tenue"]).nullable().optional() }).safeParse(input);
  if (!s.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("promise_updates").insert({ promise_id: s.data.promiseId, author_id: viewer.id, text: s.data.text, source_url: s.data.source_url ?? null, new_status: s.data.new_status ?? null });
  if (error) return { ok: false, error: error.message };
  if (s.data.new_status) {
    // Only moderators, verified media and the official themselves pass RLS here; others' status is a suggestion in the update.
    await supabase.from("promises").update({ status: s.data.new_status, verified_by: viewer.is_moderator || viewer.is_admin || (viewer.verified && viewer.account_type === "media") ? viewer.id : undefined }).eq("id", s.data.promiseId);
  }
  revalidatePath("/elus", "layout");
  return { ok: true };
}

export async function createPermanence(input: { officialId: string; title: string; description?: string; starts_at: string; ends_at: string }): Promise<Result> {
  const viewer = await viewerOrFail();
  const s = z.object({ officialId: z.string().uuid(), title: z.string().min(3).max(140), description: z.string().max(2000).optional(), starts_at: z.string(), ends_at: z.string() }).safeParse(input);
  if (!s.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const when = new Date(s.data.starts_at).toLocaleString(viewer.lang === "fr" ? "fr-FR" : "en-GB", { dateStyle: "long", timeStyle: "short" });
  const { data: post } = await supabase.from("posts").insert({ author_id: viewer.id, kind: "post", text: `${viewer.lang === "fr" ? "Permanence en ligne" : "Live session"} — ${s.data.title}\n${when}\n${viewer.lang === "fr" ? "Posez vos questions en répondant à cette publication." : "Ask your questions as replies to this post."} #Permanence`, lang: viewer.lang }).select("id").single();
  const { error } = await supabase.from("permanences").insert({ official_id: s.data.officialId, host_id: viewer.id, title: s.data.title, description: s.data.description ?? null, starts_at: s.data.starts_at, ends_at: s.data.ends_at, post_id: post?.id ?? null });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/elus/${s.data.officialId}`);
  return { ok: true };
}
export async function setPermanenceStatus(id: string, status: "planifiee" | "en_cours" | "terminee" | "annulee"): Promise<Result> {
  await viewerOrFail();
  const supabase = await createClient();
  const { error } = await supabase.from("permanences").update({ status }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/elus", "layout");
  return { ok: true };
}

export async function voteBarometer(barometerId: string, optionIdx: number): Promise<Result> {
  const viewer = await viewerOrFail();
  const supabase = await createClient();
  const { error } = await supabase.from("barometer_votes").insert({ barometer_id: barometerId, user_id: viewer.id, option_idx: optionIdx });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/barometre");
  return { ok: true };
}

export async function createProposition(input: { communeId: number; title: string; body: string }): Promise<Result> {
  const viewer = await viewerOrFail();
  const s = z.object({ communeId: z.number().int(), title: z.string().min(5).max(140), body: z.string().min(1).max(2000) }).safeParse(input);
  if (!s.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("propositions").insert({ author_id: viewer.id, commune_id: s.data.communeId, title: s.data.title, body: s.data.body }).select("id").single();
  if (error || !data) return { ok: false, error: error?.message ?? "insert" };
  await supabase.from("proposition_votes").insert({ proposition_id: data.id, user_id: viewer.id });
  revalidatePath("/idees");
  return { ok: true };
}
export async function togglePropositionVote(id: string, on: boolean): Promise<Result> {
  const viewer = await viewerOrFail();
  const supabase = await createClient();
  const { error } = on
    ? await supabase.from("proposition_votes").insert({ proposition_id: id, user_id: viewer.id })
    : await supabase.from("proposition_votes").delete().eq("proposition_id", id).eq("user_id", viewer.id);
  if (error && !error.message.includes("duplicate")) return { ok: false, error: error.message };
  return { ok: true };
}
export async function setPropositionStatus(id: string, status: "nouvelle" | "etudiee" | "adoptee" | "refusee"): Promise<Result> {
  await viewerOrFail();
  const supabase = await createClient();
  const { error } = await supabase.from("propositions").update({ status }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/idees");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Messages & notifications
// ---------------------------------------------------------------------------
export async function startConversation(userId: string): Promise<Result<{ id: string }>> {
  await viewerOrFail();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_or_create_dm", { other: userId });
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: { id: data as string } };
}
const dmAttachment = z.object({
  type: z.enum(["image", "file"]),
  path: z.string().max(300),
  name: z.string().max(200).optional(),
  size: z.number().int().nonnegative().optional(),
  mime: z.string().max(120).optional(),
  width: z.number().int().positive().max(20000).optional(),
  height: z.number().int().positive().max(20000).optional(),
  voice: z.boolean().optional(),
  preview: z.boolean().optional(),
  duration: z.number().nonnegative().max(3600).optional(),
  peaks: z.array(z.number().int().min(0).max(100)).max(64).optional(),
});

const dmSticker = z.object({ type: z.literal("sticker"), id: z.string().max(60).refine((id) => stickerFile(id) !== null) });
const dmGif = z.object({
  type: z.literal("gif"),
  id: z.string().max(80),
  url: z.string().max(400).regex(/^https:\/\/(media[0-9]?|i)\.giphy\.com\/[A-Za-z0-9_./?=&%-]+$/),
  width: z.number().int().positive().max(2000).optional(),
  height: z.number().int().positive().max(2000).optional(),
  title: z.string().max(140).optional(),
});

/**
 * `key` is the name the message got on the phone when it was written (lib/send-key.ts): the same
 * key sent again, because the answer to the first try was lost, is the same message, not a second.
 */
export async function sendMessage(conversationId: string, text: string, media: DmMedia[] = [], replyTo?: string | null, mentions: string[] = [], key?: string): Promise<Result<{ id: string }>> {
  const viewer = await viewerOrFail();
  // Photos and files (up to 10), or exactly one sticker or one GIF.
  const parsed = z.union([z.array(dmAttachment).max(DM_MAX_FILES), z.tuple([dmSticker]), z.tuple([dmGif])]).safeParse(media);
  if (!parsed.success) return { ok: false, error: "invalid" };
  // Attachments must sit in the sender's own folder of this conversation (the database checks it too).
  const prefix = `${conversationId}/${viewer.id}/`;
  if (parsed.data.some((m) => "path" in m && (!m.path.startsWith(prefix) || m.path.slice(prefix.length).includes("/")))) return { ok: false, error: "invalid" };
  if (!text.trim() && !parsed.data.length) return { ok: false, error: "empty" };
  const supabase = await createClient();
  const mine = messageIdFor(viewer.id, conversationId, key);
  const { data, error } = await supabase
    .from("messages")
    .insert({
      ...(mine ? { id: mine } : {}),
      conversation_id: conversationId,
      sender_id: viewer.id,
      text: text.trim().slice(0, 4000),
      media: parsed.data,
      // Only a message of this same conversation can be quoted, so an id from elsewhere
      // cannot be used to pull text into a conversation it does not belong to.
      reply_to: replyTo && z.string().uuid().safeParse(replyTo).success ? replyTo : null,
      // The members this message @mentions (a group): told even if they muted it. Only sent when
      // there are some, so a plain message never depends on the column (migration 0032).
      ...(() => {
        const ids = z.array(z.string().uuid()).max(50).safeParse(Array.from(new Set(mentions)));
        return ids.success && ids.data.length ? { mentions: ids.data } : {};
      })(),
    })
    .select("id")
    .single();
  if (mine && error?.code === TAKEN) return { ok: true, data: { id: mine } }; // it had arrived
  if (error) {
    // The database refused. When it is because one of the two blocked the other (dm_open,
    // migration 0027), say so; anything else stays a plain error.
    const { data: open } = await supabase.rpc("dm_open", { cid: conversationId });
    if (open !== false) return { ok: false, error: error.message };
    // Blocked, or this person only takes messages from some accounts (0036)?
    const { data: other } = await supabase.from("conversation_members").select("user_id").eq("conversation_id", conversationId).neq("user_id", viewer.id).limit(1).maybeSingle();
    const { data: state } = other ? await supabase.rpc("dm_state", { other: (other as { user_id: string }).user_id }) : { data: null };
    return { ok: false, error: state === "closed" ? "dm_closed" : "blocked" };
  }
  return { ok: true, data: { id: (data as { id: string }).id } };
}

/**
 * Sends a copy of a message into another conversation. The text and any sticker or GIF travel;
 * photos and files do not, because they live in the first conversation's own folder and only its
 * members may read them. Copying the file itself would be the honest way, and it is not worth the
 * storage yet, so the copy carries what it can and says where it came from by being a new message.
 */
export async function forwardMessage(messageId: string, toConversationId: string): Promise<Result<{ id: string }>> {
  const viewer = await viewerOrFail();
  if (!z.string().uuid().safeParse(messageId).success || !z.string().uuid().safeParse(toConversationId).success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  // Readable only if the viewer is a member of the source conversation: RLS decides, not this code.
  const { data: src } = await supabase.from("messages").select("text, media").eq("id", messageId).is("deleted_at", null).maybeSingle();
  if (!src) return { ok: false, error: "not-found" };
  const row = src as { text: string; media: DmMedia[] };
  const media = (row.media ?? []).filter((m) => m.type === "sticker" || m.type === "gif");
  if (!row.text.trim() && !media.length) return { ok: false, error: "nothing-to-forward" };
  return sendMessage(toConversationId, row.text, media);
}

/**
 * The conversations a message can be forwarded to: the viewer's own, newest first, named the way
 * the list of messages names them.
 */
export async function forwardTargets(): Promise<Result<{ items: { id: string; title: string; group: boolean }[] }>> {
  const viewer = await viewerOrFail();
  const { fetchConversations } = await import("@/lib/data/messages");
  const supabase = await createClient();
  const convs = await fetchConversations(supabase, viewer.id);
  return {
    ok: true,
    data: {
      // Only where the viewer can still write.
      items: convs.filter((c) => !c.left_at).map((c) => {
        const others = c.members.filter((m) => m.user_id !== viewer.id);
        return { id: c.id, title: c.title ?? (others.map((o) => o.profile.display_name).join(", ") || "—"), group: c.is_group };
      }),
    },
  };
}

/** Searching inside one conversation. RLS keeps this to conversations the viewer belongs to. */
export async function searchConversation(conversationId: string, query: string): Promise<Result<{ hits: { id: string; text: string; created_at: string; sender_id: string }[] }>> {
  await viewerOrFail();
  if (!z.string().uuid().safeParse(conversationId).success) return { ok: false, error: "invalid" };
  const q = query.trim().slice(0, 80);
  if (q.length < 2) return { ok: true, data: { hits: [] } };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("messages")
    .select("id, text, created_at, sender_id")
    .eq("conversation_id", conversationId)
    .is("deleted_at", null)
    // Escape what Postgres treats as wildcards, so a search for "%" finds a "%".
    .ilike("text", `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: { hits: (data ?? []) as { id: string; text: string; created_at: string; sender_id: string }[] } };
}

/**
 * Pinned, archived, or unread again: the viewer's own view of a conversation, not the other
 * member's. Only the fields passed are touched.
 */
export async function setConversationFlags(
  conversationId: string,
  flags: { pinned?: boolean; archived?: boolean; markedUnread?: boolean; muted?: boolean },
): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!z.string().uuid().safeParse(conversationId).success) return { ok: false, error: "invalid" };
  const patch: Record<string, string | boolean | null> = {};
  const now = new Date().toISOString();
  if (flags.pinned !== undefined) patch.pinned_at = flags.pinned ? now : null;
  if (flags.archived !== undefined) patch.archived_at = flags.archived ? now : null;
  if (flags.markedUnread !== undefined) patch.marked_unread = flags.markedUnread;
  // Muting from the list is for good; a timer left from an earlier timed mute goes (0032).
  if (flags.muted !== undefined) Object.assign(patch, { muted: flags.muted, muted_until: null });
  if (!Object.keys(patch).length) return { ok: true };
  const supabase = await createClient();
  const { error } = await supabase.from("conversation_members").update(patch).eq("conversation_id", conversationId).eq("user_id", viewer.id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/messages");
  return { ok: true };
}

/**
 * Read receipts on or off, both ways at once, as on WhatsApp: off means nothing is recorded when
 * this member reads, and the ticks of others are not shown to them either. Turning it off also
 * clears the reads already recorded, so the choice covers the past and not only what comes next.
 */
export async function setReadReceipts(on: boolean): Promise<Result> {
  const viewer = await viewerOrFail();
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ read_receipts: on }).eq("id", viewer.id);
  if (error) return { ok: false, error: error.message };
  if (!on) await supabase.from("conversation_members").update({ read_receipt_at: null }).eq("user_id", viewer.id);
  revalidatePath("/parametres");
  revalidatePath("/messages");
  return { ok: true };
}
export async function markNotificationsRead() {
  await viewerOrFail();
  const supabase = await createClient();
  await supabase.rpc("mark_notifications_read");
  revalidatePath("/notifications");
}

// ---------------------------------------------------------------------------
// Moderation (RLS enforces is_moderator / is_admin)
// ---------------------------------------------------------------------------
export async function moderate(input: { reportId?: string; reportIds?: string[]; postId?: string; userId?: string; action: "hide_post" | "unhide_post" | "suspend" | "ban" | "unban" | "dismiss" | "acknowledge"; reason?: string }): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!viewer.is_moderator && !viewer.is_admin) return { ok: false, error: "forbidden" };
  const supabase = await createClient();
  const now = new Date();
  // Every open report on the same post or account is settled together (the queue groups them).
  const ids = Array.from(new Set([...(input.reportIds ?? []), ...(input.reportId ? [input.reportId] : [])])).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 200);
  if (input.action === "acknowledge") {
    // "Je m'en occupe": other moderators see who is on it, so two people don't act at once.
    if (ids.length) await supabase.from("reports").update({ status: "reviewing", reviewed_by: viewer.id }).in("id", ids).eq("status", "open");
    revalidatePath("/admin");
    return { ok: true };
  }
  if (ids.length > 1 || (ids.length === 1 && !input.reportId)) input = { ...input, reportId: ids[0] };
  if (input.action === "hide_post" && input.postId) {
    await supabase.from("posts").update({ is_hidden: true }).eq("id", input.postId);
    await endLiveOfPost(input.postId).catch(() => undefined);
    await supabase.from("moderation_actions").insert({ moderator_id: viewer.id, target_user_id: input.userId ?? null, post_id: input.postId, report_id: input.reportId ?? null, action: "hide_post", reason: input.reason ?? null });
    if (input.userId) await supabase.rpc("mod_notify", { uid: input.userId, ntype: "moderation", pid: input.postId });
  }
  if (input.action === "unhide_post" && input.postId) await supabase.from("posts").update({ is_hidden: false }).eq("id", input.postId);
  if (input.action === "suspend" && input.userId) await supabase.rpc("mod_suspend", { uid: input.userId, until: new Date(now.getTime() + 7 * 86400_000).toISOString(), why: input.reason ?? null });
  if (input.action === "ban" && input.userId) await supabase.rpc("mod_suspend", { uid: input.userId, until: "2999-01-01T00:00:00Z", why: input.reason ?? null });
  if (input.action === "unban" && input.userId) await supabase.rpc("mod_suspend", { uid: input.userId, until: null, why: input.reason ?? null });
  if (input.action === "dismiss") await supabase.from("moderation_actions").insert({ moderator_id: viewer.id, report_id: input.reportId ?? null, action: "dismiss", reason: input.reason ?? null });
  if (ids.length) await supabase.from("reports").update({ status: input.action === "dismiss" ? "dismissed" : "actioned", reviewed_by: viewer.id, reviewed_at: now.toISOString() }).in("id", ids);
  revalidatePath("/admin");
  return { ok: true };
}

export async function reviewVerification(id: string, approve: boolean, notes?: string): Promise<Result> {
  const viewer = await viewerOrFail();
  // Badges and office accounts: the owner and the admins the owner names (the database checks it too).
  if (!viewer.is_admin) return { ok: false, error: "forbidden" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("review_verification", { rid: id, approve, note: notes ?? null });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin");
  return { ok: true };
}

export async function labelPost(input: { postId: string; label: "contexte" | "contestee" | "fausse" | "satire" | "officiel"; note?: string; source_url?: string }): Promise<Result> {
  const viewer = await viewerOrFail();
  const supabase = await createClient();
  const { error } = await supabase.from("post_labels").insert({ post_id: input.postId, label: input.label, note: input.note?.slice(0, 500) || null, source_url: input.source_url || null, labeled_by: viewer.id });
  if (error) return { ok: false, error: error.message };
  revalidatePath(`/p/${input.postId}`);
  return { ok: true };
}

export async function checkHandle(handle: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("handle_available", { h: handle.toLowerCase() });
  return Boolean(data);
}

const officialSchema = z.object({
  id: z.string().uuid().optional(),
  full_name: z.string().min(2).max(120),
  mandate: z.enum(["president", "vice_president", "premier_ministre", "president_institution", "prefet", "sous_prefet", "ministre", "depute", "senateur", "maire", "president_conseil_regional", "gouverneur_district", "conseiller_municipal", "conseiller_regional", "autre"]),
  title: z.string().max(140).nullable(),
  party: z.string().max(80).nullable(),
  region_id: z.number().int().nullable(),
  department_id: z.number().int().nullable(),
  commune_id: z.number().int().nullable(),
  handle: z.string().nullable().optional(),
});
export async function upsertOfficial(input: z.infer<typeof officialSchema>): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!viewer.is_admin) return { ok: false, error: "forbidden" };
  const s = officialSchema.safeParse(input);
  if (!s.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { handle, id, ...rest } = s.data;
  let profile_id: string | null = null;
  if (handle) {
    const { data: p } = await supabase.from("profiles").select("id").eq("handle", handle.replace(/^@/, "").toLowerCase()).maybeSingle();
    profile_id = p?.id ?? null;
  }
  const row = { ...rest, profile_id, created_by: viewer.id, claimed_at: profile_id ? new Date().toISOString() : null };
  const { error } = id ? await supabase.from("officials").update(row).eq("id", id) : await supabase.from("officials").insert(row);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/elus");
  revalidatePath("/admin");
  return { ok: true };
}

export async function createBarometer(input: { month: string; question: string; options: string[]; closes_at: string }): Promise<Result> {
  const viewer = await viewerOrFail();
  if (!viewer.is_admin) return { ok: false, error: "forbidden" };
  const s = z.object({ month: z.string(), question: z.string().min(5).max(200), options: z.array(z.string().min(1).max(60)).min(2).max(6), closes_at: z.string() }).safeParse(input);
  if (!s.success) return { ok: false, error: "invalid" };
  const supabase = await createClient();
  const { error } = await supabase.from("barometers").insert({ ...s.data, created_by: viewer.id });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/barometre");
  return { ok: true };
}

/**
 * Switch the interface between French and English. Works for visitors (a cookie) and
 * members (saved on the profile as well, so it follows them to every device).
 */
export async function setLanguage(lang: "fr" | "en"): Promise<Result> {
  if (lang !== "fr" && lang !== "en") return { ok: false, error: "invalid" };
  const store = await cookies();
  store.set("lang", lang, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  const viewer = await getSelfViewer();
  if (viewer && viewer.lang !== lang) {
    const supabase = await createOwnClient();
    const { error } = await supabase.from("profiles").update({ lang }).eq("id", viewer.id);
    if (error) return { ok: false, error: error.message };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Découvertes: the town hall's own words on its commune page
// ---------------------------------------------------------------------------
const showcaseSchema = z.object({
  communeId: z.number().int().positive(),
  tagline: z.string().trim().max(90),
  message: z.string().trim().max(700),
  eventTitle: z.string().trim().max(90),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
  eventText: z.string().trim().max(300),
  website: z.string().trim().max(200).regex(/^https:\/\/\S+$/).or(z.literal("")),
});

/** Saved by the commune's mayor or a moderator; the database checks the right (can_edit_showcase). */
export async function saveShowcase(input: z.infer<typeof showcaseSchema>): Promise<Result> {
  const viewer = await viewerOrFail();
  const parsed = showcaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const v = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.from("commune_showcases").upsert({
    commune_id: v.communeId,
    tagline: v.tagline || null,
    message: v.message || null,
    event_title: v.eventTitle || null,
    event_date: v.eventDate || null,
    event_text: v.eventText || null,
    website: v.website || null,
    updated_by: viewer.id,
    updated_at: new Date().toISOString(),
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/decouvertes", "layout");
  return { ok: true };
}
