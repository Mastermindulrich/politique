import localFont from "next/font/local";

// Fonts ship with the site (no request to another server, no flash of fallback text): for the root layout and for the last-resort error screen, which
// replaces it.
const sans = localFont({ src: "./fonts/inter-latin.woff2", variable: "--font-sans", weight: "100 900", display: "swap" });
const display = localFont({ src: "./fonts/space-grotesk-latin.woff2", variable: "--font-display", weight: "300 700", display: "swap" });

export const fontClasses = `${sans.variable} ${display.variable}`;
