/**
 * Acting for an office account (migration 0034, Ulrich 2026-12-14: "let's do the x system").
 *
 * A member on an office's team switches to it from the menu. The choice is kept in the cookie
 * ACT_COOKIE (the office's id, nothing secret), and every request to the database then carries
 * the header ACT_HEADER with the member's own session. The database checks on each request that
 * the member is still on that office's team (politique.pre_request) and runs it as the office.
 * The office's sign-in code is never shared, and removing a member ends their access at once.
 */
export const ACT_COOKIE = "pq-act";
export const ACT_HEADER = "x-pq-act";
export const ACT_MAX_AGE = 60 * 60 * 24 * 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isOfficeId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** titulaire: the holder's own personal account. admin: also manages the team. contributeur: publishes. */
export type OfficeRole = "titulaire" | "admin" | "contributeur";

export type Acting = {
  officialId: string;
  role: OfficeRole;
  /** The office's title ("Maire de Boundiali"). */
  title: string;
  /** The member behind it. */
  by: { id: string; handle: string; display_name: string; avatar_url: string | null };
};

/** May manage the team (invite, change roles, remove). */
export const canManage = (role: OfficeRole | null | undefined) => role === "titulaire" || role === "admin";

/** The value of the cookie in the browser, for the browser's own database client. */
export function actingCookie(cookie: string): string | null {
  const m = cookie.match(new RegExp(`(?:^|; )${ACT_COOKIE}=([^;]+)`));
  const v = m ? decodeURIComponent(m[1]) : null;
  return isOfficeId(v) ? v : null;
}

export function roleLabel(role: OfficeRole, fr: boolean): string {
  if (role === "titulaire") return fr ? "Titulaire" : "Office holder";
  if (role === "admin") return fr ? "Administrateur" : "Admin";
  return fr ? "Contributeur" : "Contributor";
}
