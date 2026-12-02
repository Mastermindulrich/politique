/** @type {import('next').NextConfig} */
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
module.exports = {
  reactStrictMode: true,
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
    ];
  },
  // The service worker must always be fresh so fixes to notifications reach every device.
  async headers() {
    // Stickers and the emoji list change only with a release: phones keep them a day.
    const keep = [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }];
    return [
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Content-Type", value: "application/javascript; charset=utf-8" }] },
      // iPhone reads this to open politique-ci.com links straight in the app (universal links).
      { source: "/.well-known/apple-app-site-association", headers: [{ key: "Content-Type", value: "application/json" }] },
      { source: "/stickers/:path*", headers: keep },
      { source: "/emoji/:path*", headers: keep },
    ];
  },
};
