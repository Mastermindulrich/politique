// Phone numbers for log-in. Ivorian numbers have 10 digits since 2021 (07 xx xx xx xx);
// they become +225 07…. Numbers from abroad are typed with their + and country code.
// Pure functions: used by the forms, the server actions and the tests.

/** "+2250701020304" from "07 01 02 03 04", "00225 0701020304" or "+225 07…"; null if it is not a number. */
export function normalizePhone(input: string): string | null {
  let s = input.trim().replace(/[\s.\-()]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  if (/^\d{10}$/.test(s)) s = `+225${s}`;
  if (!/^\+[1-9]\d{7,14}$/.test(s)) return null;
  // Côte d'Ivoire: exactly 10 digits after +225, starting 01, 05, 07 (mobile) or 2x (fixed).
  if (s.startsWith("+225") && !/^\+225(0[157]|2[157])\d{8}$/.test(s)) return null;
  return s;
}

/** "+225 07 01 02 03 04" for display. */
export function formatPhone(e164: string) {
  const m = /^\+225(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(e164);
  return m ? `+225 ${m.slice(1).join(" ")}` : e164;
}

/** Supabase stores phones without the "+". */
export const bare = (e164: string) => e164.replace(/^\+/, "");
