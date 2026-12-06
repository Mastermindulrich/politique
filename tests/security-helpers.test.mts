// The small guards behind the December 2026 security review: where a "come back here" link may
// lead, which addresses count as our own photos, what a website field may hold, and how network
// addresses are grouped for rate limits.
// Run: NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co node --experimental-strip-types tests/security-helpers.test.mts
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://example.supabase.co";
const { safePath } = await import("../lib/join.ts");
const { isSiteMedia, cleanWebsite } = await import("../lib/site-media.ts");

let passed = 0;
const assert = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT: " + m); passed++; };
const SITE = "https://www.politique-ci.com";

// --- safePath: only a path on this site, once a browser has parsed it -------------------------
for (const bad of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "//evil.example", "/\\evil.example", "/\\/evil.example", "/a\\b",
  "https://evil.example", "javascript:alert(1)", "evil.example", "", null, undefined, "/\u0000x", "/\u007fx"]) {
  assert(safePath(bad as string) === "/accueil", `refused: ${JSON.stringify(bad)}`);
  assert(safePath(bad as string, "") === "", `refused with another fallback: ${JSON.stringify(bad)}`);
}
for (const good of ["/accueil", "/p/123?x=1#y", "/parametres#compte", "/idees", "/u/awa_kone", "/%09/evil.example", "/a//b", "/recherche?q=école"]) {
  assert(safePath(good) === good, `kept: ${good}`);
  assert(new URL(safePath(good), SITE).origin === SITE, `stays on the site: ${good}`);
}

// --- isSiteMedia: a file of our own media bucket ------------------------------------------------
const BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/politique-media/`;
const me = "0b6b6c0e-1111-4222-8333-444455556666";
const other = "9a9a9a9a-1111-4222-8333-444455556666";
assert(isSiteMedia(`${BASE}${me}/1765000000000-ab12cd.jpg`), "an uploaded photo");
assert(isSiteMedia(`${BASE}${me}/1765000000000-ab12cd.d.webp`), "its light copy");
assert(isSiteMedia(`${BASE}${me}/avatar-1765000000000.png`, me), "my own avatar");
assert(!isSiteMedia(`${BASE}${other}/avatar-1765000000000.png`, me), "someone else's folder is not mine");
for (const bad of ["https://evil.example/pixel.gif", `https://evil.example/storage/v1/object/public/politique-media/${me}/a.jpg`,
  `${BASE.replace("https://", "http://")}${me}/a.jpg`, `${BASE.replace(".co/", ".co.evil.example/")}${me}/a.jpg`,
  `${BASE}../../../auth/v1/logout`, `${BASE}${me}/../${other}/a.jpg`, `${BASE}${me}/%2e%2e/a.jpg`, `${BASE}${me}/a.jpg?x=1`, `${BASE}${me}/a.jpg#x`,
  `${BASE}${me}/a b.jpg`, `${BASE}${me}`, `${BASE}${me}/`, `${BASE}${me}/${"a".repeat(400)}.jpg`, "javascript:alert(1)", "data:image/png;base64,AAAA", "", null, undefined, 42, {}]) {
  assert(!isSiteMedia(bad), `not ours: ${String(bad).slice(0, 70)}`);
}

// --- cleanWebsite ---------------------------------------------------------------------------------
assert(cleanWebsite("") === null && cleanWebsite("   ") === null && cleanWebsite(null) === null && cleanWebsite(undefined) === null, "nothing is nothing");
assert(cleanWebsite("mairie-cocody.ci") === "https://mairie-cocody.ci", "https:// is added");
assert(cleanWebsite("  https://mairie.ci/cocody?x=1  ") === "https://mairie.ci/cocody?x=1", "trimmed");
assert(cleanWebsite("http://old.ci") === "http://old.ci", "http stays");
for (const bad of ["javascript:alert(1) //", "https://a.ci/<script>", 'https://a.ci/"x', "https://a.ci/ b", "https://a.ci/'x", "https://a.ci/\\x", "https://" + "a".repeat(200) + ".ci", "localhost", "https://"]) {
  assert(cleanWebsite(bad) === false, `not a website: ${bad.slice(0, 40)}`);
}
// A script address can only ever become a dead https:// link.
const js = cleanWebsite("javascript:alert(1)");
assert(js === false || (typeof js === "string" && js.startsWith("https://")), "javascript: never survives as a scheme");

// --- networkOf: what one visitor's "address" is for the rate limits ------------------------------
const { networkOf } = await import("../lib/network-of.ts");
assert(networkOf("41.207.12.34") === "41.207.12.34", "an IPv4 address is itself");
assert(networkOf("::ffff:41.207.12.34") === "41.207.12.34", "IPv4 written the IPv6 way");
assert(networkOf("2001:42d8:1:2:aaaa:bbbb:cccc:dddd") === "2001:42d8:1:2", "IPv6: the /64");
assert(networkOf("2001:42d8:1:2::1") === networkOf("2001:42d8:1:2:ffff:ffff:ffff:ffff"), "two addresses of one /64 are one visitor");
assert(networkOf("2001:42d8:1:3::1") !== networkOf("2001:42d8:1:2::1"), "another /64 is another visitor");
assert(networkOf("2001:db8::1") === "2001:db8:0:0", "the short form is expanded");
assert(networkOf("2001:0DB8:0000:0000::1") === "2001:db8:0:0", "case and leading zeros do not make a new visitor");
assert(networkOf("::1") === "0:0:0:0", "loopback");

console.log(`security-helpers: ${passed} checks passed`);
