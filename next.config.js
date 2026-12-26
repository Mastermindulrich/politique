/** @type {import('next').NextConfig} */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

// ---------------------------------------------------------------------------
// Security headers, sent with every page, file and API answer.
// ---------------------------------------------------------------------------
const origin = (value, fallback = "") => {
  try {
    return new URL(value).origin;
  } catch {
    return fallback;
  }
};
const dev = process.env.NODE_ENV !== "production";
const supabase = origin(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseLive = supabase.replace(/^http/, "ws"); // live messages and notifications (WebSocket)
const posthog = origin(process.env.NEXT_PUBLIC_POSTHOG_HOST, "https://us.i.posthog.com");
const posthogAssets = posthog.replace(".i.posthog.com", "-assets.i.posthog.com");
// Vercel's comment toolbar, on preview deployments only.
const toolbar = process.env.VERCEL_ENV === "preview" ? ["https://vercel.live"] : [];

// The browser only runs scripts served by this site (plus the error-reporting helper), only talks
// to this site, its own database and storage, and the audience measurement, never lets another
// site put POLITIQUE in a frame (clickjacking), and never sends a form anywhere but here or to
// the sign-in pages of Google and Apple.
const csp = [
  ["default-src", "'self'"],
  // Next.js writes small inline scripts into every page; 'wasm-unsafe-eval' is for the on-device
  // call effects (MediaPipe, WebAssembly). No eval in production.
  ["script-src", "'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", dev ? "'unsafe-eval'" : "", posthogAssets, ...toolbar],
  ["style-src", "'self'", "'unsafe-inline'"],
  // Photos come from our storage; link cards and GIFs from the sites they point to.
  ["img-src", "'self'", "data:", "blob:", "https:", supabase],
  ["media-src", "'self'", "data:", "blob:", "https:", supabase],
  ["font-src", "'self'", "data:"],
  ["connect-src", "'self'", "data:", "blob:", supabase, supabaseLive, posthog, posthogAssets, ...toolbar, dev ? "ws:" : ""],
  ["worker-src", "'self'", "blob:"],
  ["manifest-src", "'self'"],
  ["frame-src", "'self'", ...toolbar],
  ["frame-ancestors", "'none'"],
  ["object-src", "'none'"],
  ["base-uri", "'self'"],
  ["form-action", "'self'", supabase, "https://accounts.google.com", "https://appleid.apple.com"],
  // Not on a local stack served over plain http.
  ...(dev || !supabase.startsWith("https://") ? [] : [["upgrade-insecure-requests"]]),
]
  .map((d) => d.filter(Boolean).join(" "))
  .join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // Two years of HTTPS only, sub-domains included.
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Other sites learn that a visitor came from POLITIQUE, never which page or conversation.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  // Camera, microphone, screen and position: this site only (calls, photos, nearby pharmacies).
  // Everything else a page could ask a phone for is switched off.
  {
    key: "Permissions-Policy",
    value:
      "camera=(self), microphone=(self), display-capture=(self), geolocation=(self), fullscreen=(self), picture-in-picture=(self), " +
      "payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=()",
  },
];

module.exports = {
  reactStrictMode: true,
  // Which build a page came from, so an open tab can tell when the site was updated under it
  // (lib/site-version.ts, /api/version). Same value in the page and on the server of one deploy.
  env: { NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "" },
  basePath,
  images: { formats: ["image/avif", "image/webp"] },
  experimental: {
    // Going back to a page seen in the last 30 s (feed -> post -> back) shows it instantly
    // from the browser's memory instead of asking the server again across the ocean.
    // Anything a member changes (post, like, follow...) still refreshes it right away,
    // because the server actions call revalidatePath, which empties this memory.
    // "static" also covers the main tabs fetched ahead of time (prefetch in shell/nav.tsx).
    staleTimes: { dynamic: 30, static: 30 },
  },
  // Share images read their fonts from disk; make sure the files ship with those functions.
  outputFileTracingIncludes: { "/**/*": ["./lib/og/fonts/*.ttf"] },
  // The procedures left the library for their own section (/demarches): old links still work.
  async redirects() {
    return [
      { source: "/bibliotheque/demarches", destination: "/demarches", permanent: true },
      { source: "/bibliotheque/demarches/:id", destination: "/demarches/:id", permanent: true },
      // "Mes élus" became the officials of "Ma commune". Sent on before any page renders: the page's
      // own redirect() ran after the loading screen had streamed, and on a direct visit (old link,
      // bookmark, notification) React stopped on "Application error" for a moment (#310).
      { source: "/mes-elus", destination: "/ma-commune", permanent: false },
    ];
  },
  // Security headers everywhere (above). The service worker must always be fresh so fixes to
  // notifications reach every device.
  async headers() {
    // Files in public/ are served by name, without the content hash Next puts on its own
    // scripts, and Vercel's default for them is "max-age=0, must-revalidate": every visit asks
    // the server again for each icon, guide video, PDF and effects model (a round trip each,
    // ~0.5 s on a slow Ivorian mobile line). Big apps split their files the same way: a name
    // that changes with the content is kept for good, a fixed name is kept a day and refreshed
    // in the background. tests/static-cache.test.mjs checks every folder of public/ has a rule.
    // Stickers, emoji, icons, guide pictures/videos and library PDFs change only with a release:
    // phones keep them a day and, for a week after, show the kept copy while fetching the new one.
    const keep = [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }];
    // The effects runtime and models live under their version (/mediapipe/1.3.0/, MP_VERSION in
    // lib/call-effects.ts; the models are the pinned ".../1/" files): a new version is a new
    // address, so a phone never needs to ask again. ~4 MB the camera effects no longer re-check.
    const forever = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Content-Type", value: "application/javascript; charset=utf-8" }] },
      // iPhone reads this to open politique-ci.com links straight in the app (universal links).
      { source: "/.well-known/apple-app-site-association", headers: [{ key: "Content-Type", value: "application/json" }] },
      { source: "/stickers/:path*", headers: keep },
      { source: "/emoji/:path*", headers: keep },
      { source: "/icons/:path*", headers: keep },
      { source: "/brand/:path*", headers: keep },
      { source: "/guide/:path*", headers: keep },
      { source: "/get-app/:path*", headers: keep },
      // Only the files: /bibliotheque and /bibliotheque/<id> are also pages, which must stay fresh.
      { source: "/bibliotheque/:file([^/]+\\.(?:pdf|zip))", headers: keep },
      { source: "/mediapipe/:version(\\d+\\.\\d+\\.\\d+)/:path*", headers: forever },
    ];
  },
};
