/**
 * The name a message gets on this phone the moment it is written (a UUID). It travels with every
 * try, so the server knows a second try of the same message from a second message: when the first
 * try did arrive and only the answer was lost on a weak network, nobody receives it twice. Same
 * idea as WhatsApp's and Signal's message ids; the server's half is messageIdFor (lib/app-messages.ts).
 */
export function newSendKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Safari before 15.4.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
