/**
 * Login codes are 6 to 8 digits: Supabase's code length is a project setting, and the
 * shared project sends 8 by e-mail. Never hard-code one length in a code field.
 */
export const CODE_MIN = 6;
export const CODE_MAX = 8;

/** Keeps the digits of what was typed or pasted, up to the longest code. */
export const codeDigits = (value: string) => value.replace(/\D/g, "").slice(0, CODE_MAX);

/**
 * Whether the field should send the code by itself. A whole code arriving at once (the
 * phone's autofill, or a paste) goes as soon as it is long enough; typed digit by digit,
 * it goes at the longest length, and a shorter code is sent with the button.
 */
export const shouldAutoSubmit = (previous: string, next: string) =>
  next.length === CODE_MAX || (next.length >= CODE_MIN && next.length - previous.length > 1);
