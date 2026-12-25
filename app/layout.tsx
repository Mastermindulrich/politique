import "./globals.css";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Suspense } from "react";
import { NavProgress } from "./components/shell/nav-progress";
import { site } from "@/lib/content";
import { InAppShell } from "./components/shell/in-app";
import { BootPrefs } from "./components/shell/boot-prefs";
import { BOOT_PREFS } from "@/lib/boot-prefs";
import { OfflineStrip } from "./components/shell/offline-strip";
import { VersionWatch } from "./components/shell/version-watch";
import { Telemetry } from "./components/shell/telemetry";
import { VercelInsights } from "./components/shell/vercel-insights";
import { AppUpdateGate } from "./components/shell/app-update";
import { KeyboardAware } from "./components/shell/keyboard-aware";
import { PressGlow } from "./components/shell/press-glow";
import { NavDepth } from "./components/shell/back-button";
import { EdgeBack } from "./components/shell/edge-back";
import { ConfirmProvider } from "./components/ui/sheet";
import { ToastProvider } from "./components/ui/toast";

// Fonts ship with the site (no request to another server, no flash of fallback text).
const sans = localFont({ src: "./fonts/inter-latin.woff2", variable: "--font-sans", weight: "100 900", display: "swap" });
const display = localFont({ src: "./fonts/space-grotesk-latin.woff2", variable: "--font-display", weight: "300 700", display: "swap" });

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0f11" },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(site.origin),
  applicationName: site.name,
  // Installed on a phone's home screen, the site opens like an app (and iPhones then allow Web Push).
  appleWebApp: { capable: true, title: "POLITIQUE", statusBarStyle: "default" },
  title: {
    default: "POLITIQUE — Le réseau social politique de la Côte d'Ivoire",
    template: "%s | POLITIQUE",
  },
  description:
    "POLITIQUE met les citoyens et leurs élus sur le même espace public : publications, sondages, interpellations et comptes vérifiés.",
  openGraph: {
    type: "website",
    siteName: site.name,
    locale: "fr_CI",
    alternateLocale: "en_US",
  },
  twitter: { card: "summary_large_image" },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } },
  // Each page names its own address as the one to index ("./" = this page, without ?tab= or ?tri=),
  // so Google does not split one page into several copies. Pages with their own alternates win.
  alternates: { canonical: "./" },
  // Search Console / Bing Webmaster ownership tags, set on Vercel when the owner verifies the site
  // with the "HTML tag" method (the DNS method needs nothing here).
  verification: {
    google: process.env.GOOGLE_SITE_VERIFICATION || undefined,
    other: process.env.BING_SITE_VERIFICATION ? { "msvalidate.01": process.env.BING_SITE_VERIFICATION } : undefined,
  },
};

// The root layout reads no cookie on the server, so public pages can be served from the
// edge cache. Theme, language and the app/Android marks come from the visitor's cookies and phone,
// applied before paint (lib/boot-prefs.ts), and applied again once React has drawn the page
// (BootPrefs: a hydration error used to wipe them).

// Page translation (Safari, Chrome, Google Translate) swaps the text React wrote for its own
// nodes. When React later adds or removes a node next to that text, the browser throws and
// the whole page turns into "Application error". This guard lets those operations through
// quietly instead (the approach suggested by the React team in facebook/react#11538).
const domGuard =
  "(function(){if(typeof Node!=='function'||!Node.prototype)return;var r=Node.prototype.removeChild;Node.prototype.removeChild=function(c){if(c.parentNode!==this)return c;return r.apply(this,arguments)};var i=Node.prototype.insertBefore;Node.prototype.insertBefore=function(n,ref){if(ref&&ref.parentNode!==this)return n;return i.apply(this,arguments)}})()";

const supabaseOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin;
  } catch {
    return null;
  }
})();

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" data-theme="system" className={`${sans.variable} ${display.variable}`} suppressHydrationWarning>
      <head>
        {/* Post photos, avatars and the members' data come from Supabase: open that connection
            while the page is still being read, instead of after the scripts start (saves the DNS,
            TCP and TLS round trips, several hundred ms on a phone network). Images use the plain
            connection, fetch() the anonymous (CORS) one, hence both. */}
        {supabaseOrigin && <link rel="preconnect" href={supabaseOrigin} />}
        {supabaseOrigin && <link rel="preconnect" href={supabaseOrigin} crossOrigin="anonymous" />}
        <script dangerouslySetInnerHTML={{ __html: BOOT_PREFS }} />
        <script dangerouslySetInnerHTML={{ __html: domGuard }} />
      </head>
      <body>
        <Suspense fallback={null}>
          <NavProgress />
        </Suspense>
        <BootPrefs />
        <InAppShell />
        <OfflineStrip />
        <VersionWatch />
        <Telemetry />
        <VercelInsights />
        <AppUpdateGate />
        <KeyboardAware />
        <PressGlow />
        <Suspense fallback={null}>
          <NavDepth />
        </Suspense>
        <EdgeBack />
        <ConfirmProvider>
          <ToastProvider>{children}</ToastProvider>
        </ConfirmProvider>
      </body>
    </html>
  );
}
