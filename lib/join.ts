/** Only same-site paths may be used as a "come back here" target. */
export function safePath(next: string | undefined | null, fallback = "/accueil") {
  // A path on this site and nothing else. Browsers drop tabs and line breaks from an address and
  // read "\\" as "/", so "/\t/evil.example" would otherwise leave the site: no control character,
  // no backslash, and the address must still be ours once a browser has parsed it.
  if (!next || !next.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  try {
    return new URL(next, "https://politique.invalid").origin === "https://politique.invalid" ? next : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Where a visitor is sent when they reach something only members can do or see:
 * a page that says what they get by joining, with sign-up first and log-in second.
 */
export function joinHref(next?: string) {
  const here = next ?? (typeof window !== "undefined" ? window.location.pathname + window.location.search : "");
  return here && here !== "/" ? `/rejoindre?next=${encodeURIComponent(here)}` : "/rejoindre";
}
