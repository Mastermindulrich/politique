import type { CapacitorConfig } from "@capacitor/cli";

/**
 * POLITIQUE app shell.
 *
 * The app opens the live site, so every change deployed on Vercel reaches the
 * Android and iOS apps at once, without a store update. Capacitor injects its
 * native bridge into pages of this host only, which is how the site reaches
 * native push (see lib/native.ts in the site).
 *
 * Only a change to this folder (native code, plugins, icons) needs a new store build.
 */
const SITE = process.env.POLITIQUE_URL || "https://www.politique-ci.com";

const config: CapacitorConfig = {
  appId: "com.politiqueci.app",
  appName: "POLITIQUE",
  webDir: "www",
  // The site reads this to know it runs inside the app (no "add to Home Screen" tips, native push).
  appendUserAgent: "PolitiqueApp/1.0",
  backgroundColor: "#16181C",
  server: {
    url: `${SITE}/accueil`,
    // Shown when the phone is offline or the site cannot be reached.
    errorPath: "offline.html",
    // Our own storage serves photos and documents; everything else opens in the phone's browser.
    // Only our own project's address: the app's bridge is never handed to another site.
    allowNavigation: ["www.politique-ci.com", "politique-ci.com", "politique.prototypex.org", "jkkuzpqhyoynvbysjhkb.supabase.co"],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    // "PolitiqueAndroid/2": this build draws its own notifications, follows the back gesture and
    // has the app's shell plugin (the site reads it: lib/native.ts, app/components/shell).
    appendUserAgent: "PolitiqueApp/1.0 PolitiqueAndroid/2",
  },
  ios: {
    contentInset: "never",
    scrollEnabled: true,
    // The site's own domains (WKAppBoundDomains in ios/App/App/Info.plist) are "app-bound": that is
    // what lets the web view run the site's service worker, which keeps pages and photos for offline
    // use (public/sw.js). Other sites already open in the in-app browser sheet (in-app.tsx).
    limitsNavigationsToAppBoundDomains: true,
  },
  plugins: {
    // Back is handled by the app itself on Android (MainActivity.java): it asks the page first,
    // and on the first screen leaves it to Android, which shows the home screen behind the app.
    App: { disableBackButtonHandler: true },
    SystemBars: { insetsHandling: "native", initialViewportFitValueHint: "cover" },
    SplashScreen: {
      // The page hides the splash as soon as it is painted (app/components/shell/in-app.tsx);
      // this is the ceiling for a slow connection.
      launchShowDuration: 3000,
      launchFadeOutDuration: 200,
      launchAutoHide: true,
      backgroundColor: "#16181C",
      showSpinner: false,
      androidScaleType: "CENTER_CROP",
      splashFullScreen: false,
      splashImmersive: false,
    },
    // The page keeps its own keyboard handling (chat-viewport.tsx follows visualViewport);
    // the plugin is only used to hide the "< > Done" bar above the iPhone keyboard.
    Keyboard: { resize: "none" },
    PushNotifications: {
      // In the foreground the site already shows its own live banner and sound.
      presentationOptions: [],
    },
  },
};

export default config;
