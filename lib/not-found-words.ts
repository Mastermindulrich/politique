// Turns an address that led to the 404 page into words to search.

/**
 * The words of the address that led nowhere, ready to search: "/demarches/passport-biometrique"
 * becomes "passport biometrique". Ids, numbers and file extensions are dropped; the section name
 * stays out when a more precise word follows it. Pure, exported for tests.
 */
export function wordsFromPath(path: string): string {
  let segs: string[];
  try {
    segs = decodeURIComponent(path.split(/[?#]/)[0] || "").split("/").filter(Boolean);
  } catch {
    segs = (path.split(/[?#]/)[0] || "").split("/").filter(Boolean);
  }
  // "/demarches/passport": search "passport", not "demarches passport".
  const rest = segs.length > 1 ? segs.slice(1) : segs;
  const pick = rest
    .map((s) => s.replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[-_+.]+/g, " ").trim())
    .filter((s) => s.length > 1 && !/^[0-9a-f]{8}( ?[0-9a-f]{4}){3} ?[0-9a-f]{12}$/i.test(s) && !/^\d+$/.test(s));
  return pick.join(" ").replace(/\s+/g, " ").slice(0, 60).trim();
}

/** The words of a handle nobody has, to search with: "aya_k" -> "aya k". Pure, exported for tests. */
export function handleWords(handle: string): string {
  return handle.replace(/^@/, "").replace(/[_.\-]+/g, " ").replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
}
