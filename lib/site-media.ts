/**
 * Photos and videos shown to members only ever come from POLITIQUE's own storage: a file hosted
 * elsewhere would tell its host who looked at it, and from which network address. The database
 * applies the same rule to whatever reaches it (is_site_media, migration 0027).
 */
const BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL || ""}/storage/v1/object/public/politique-media/`;
const NAME = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9._-]+)+$/;

/** A file of the media bucket; with `ownerId`, one that sits in that member's own folder. */
export function isSiteMedia(url: unknown, ownerId?: string): url is string {
  if (typeof url !== "string" || url.length > 400 || !url.startsWith(BASE)) return false;
  const rest = url.slice(BASE.length);
  if (!NAME.test(rest) || rest.includes("..")) return false;
  return ownerId ? rest.startsWith(`${ownerId}/`) : true;
}

/**
 * A profile's website as it is stored: a plain http(s) link, "https://" added when it is missing.
 * Null for none, false when it cannot be a link.
 */
export function cleanWebsite(input: string | null | undefined): string | null | false {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (url.length > 200 || /[\s<>"'\\]/.test(url)) return false;
  try {
    const u = new URL(url);
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".") ? url : false;
  } catch {
    return false;
  }
}
