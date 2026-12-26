/**
 * Ages on POLITIQUE (Ulrich, 2026-12-26): members are 16 or over, and accounts under 18 get the
 * protections of migration 0036 (protected posts and messages from accounts they follow by
 * default, no sensitive media, no live of their own...). The database decides; these helpers only
 * serve the forms, and answer the same thing as its age_on().
 */
export const MIN_AGE = 16;
export const ADULT_AGE = 18;

/** Set after an under-16 answer, so that the form is not simply filled in again. httpOnly. */
export const TOO_YOUNG_COOKIE = "age-min";

/** Full years on `today` (Abidjan is on UTC) for a YYYY-MM-DD date, or null when it is not a possible birth date. */
export function ageOf(birth: string, today = new Date()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  // 31 February and the like roll over to another day: not a date.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  if (date > today) return null;
  let age = today.getUTCFullYear() - y;
  if (today.getUTCMonth() < mo - 1 || (today.getUTCMonth() === mo - 1 && today.getUTCDate() < d)) age--;
  return age > 119 ? null : age;
}

type AgeRow = { birth_date?: string | null; minor_declared?: boolean; needs_birth_date?: boolean; underage?: boolean } | null | undefined;

/** Is the signed-in member under 18? From their own private row only: nobody else's age is ever readable. */
export function isTeen(p: AgeRow): boolean {
  if (!p) return false;
  const age = p.birth_date ? ageOf(p.birth_date) : null;
  return Boolean(p.minor_declared || p.needs_birth_date || p.underage || (age !== null && age < ADULT_AGE));
}
