/**
 * An IPv6 customer owns a whole /64 and can change address inside it at will: count the /64.
 * IPv4 addresses, and IPv4 written the IPv6 way, are kept whole.
 */
export function networkOf(ip: string): string {
  const v4 = ip.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head.split(":").filter(Boolean);
  const t = tail.split(":").filter(Boolean);
  const full = ip.includes("::") ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}
