"use client";

import { useEffect, useState } from "react";
import { androidShell } from "@/lib/android-shell";
import { androidBuild, nativePlatform } from "@/lib/native";

/**
 * "Update required" for the iPhone and Android apps (Ulrich, 2026-12-05).
 *
 * The apps load this site, so this works in every build already installed: the native App plugin
 * (shipped since the first build) tells the page its own version and build number. Each time the
 * app opens or comes back to the front, the page sends them to /api/app/open, which records the
 * build for the owner's count and answers whether it is below the minimum set in the control center
 * (Réglages du site > Version des applications). Below it, this screen covers everything and cannot
 * be closed; its button opens the App Store (TestFlight while the address set in the control center
 * is a TestFlight one, and the text follows) or, on Android, Google Play's own update sheet over the
 * app (builds that have it; the Play Store page otherwise).
 *
 * Does nothing on the website. If the check cannot reach the server, the app keeps working.
 */

type AppInfo = { version: string; build: string };
type ShellPlugin = {
  setDeviceToken: (o: { token: string; lang?: string }) => Promise<void>;
  /** Android, from the build with Start.java on; earlier ones answer "not implemented", which is ignored. */
  tune?: (o: { start: string; warm: string[]; quic: string[] }) => Promise<void>;
};
type AppPlugin = {
  getInfo: () => Promise<AppInfo>;
  addListener: (e: "appStateChange", cb: (s: { isActive: boolean }) => void) => Promise<{ remove: () => void }>;
};

const INSTALL_KEY = "app-install-id";
/** At most one check per this long, however often the app comes back to the front. */
const EVERY = 60_000;

function installId() {
  try {
    let id = localStorage.getItem(INSTALL_KEY);
    if (!id) {
      id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(INSTALL_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

const copy = {
  fr: {
    title: "Mettez POLITIQUE à jour",
    body: "Une nouvelle version de l'application est disponible. Installez-la pour continuer : elle corrige des problèmes et apporte les dernières nouveautés.",
    ios: "Touchez le bouton, puis « Mettre à jour » sur la page de POLITIQUE dans l'App Store.",
    iosBeta: "Touchez le bouton, puis « Mettre à jour » à côté de POLITIQUE dans TestFlight.",
    android: "Touchez le bouton, puis « Mettre à jour » sur la page de POLITIQUE.",
    button: "Mettre à jour",
    yours: "Votre version",
    needed: "Version minimale",
  },
  en: {
    title: "Update POLITIQUE",
    body: "A new version of the app is available. Install it to keep going: it fixes problems and brings the latest features.",
    ios: "Tap the button, then “Update” on POLITIQUE's page in the App Store.",
    iosBeta: "Tap the button, then “Update” next to POLITIQUE in TestFlight.",
    android: "Tap the button, then “Update” on POLITIQUE's page.",
    button: "Update",
    yours: "Your version",
    needed: "Minimum version",
  },
};

type Gate = { url: string; min: number; version: string; build: number; platform: "ios" | "android" };

export function AppUpdateGate() {
  const [gate, setGate] = useState<Gate | null>(null);

  useEffect(() => {
    const platform = nativePlatform();
    if (!platform) return;
    let stopped = false;
    let last = 0;
    let handle: { remove: () => void } | undefined;

    // Boxed: a Capacitor plugin looks like a promise and must never be resolved with (lib/native.ts).
    const box = import("@capacitor/core")
      .then(({ registerPlugin }) => ({ app: registerPlugin<AppPlugin>("App"), shell: registerPlugin<ShellPlugin>("PolitiqueShell") }))
      .catch(() => null);

    const check = async () => {
      if (Date.now() - last < EVERY) return;
      last = Date.now();
      try {
        const p = await box;
        if (!p) return;
        const info = await p.app.getInfo();
        const build = Number.parseInt(info.build, 10);
        if (!Number.isFinite(build)) return;
        const r = await fetch("/api/app/open", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ platform, build, version: info.version, install: installId() }),
        });
        if (!r.ok || stopped) return;
        const a = (await r.json()) as { required?: boolean; url?: string; min?: number; deviceToken?: string | null; lang?: string | null; start?: string };
        // The widgets and the share sheet act with this token (lib/app-token.ts); null = signed out,
        // and the phone forgets it. Builds before the widgets answer "not implemented": ignored.
        if ((platform === "ios" || androidBuild() >= 2) && a.deviceToken !== undefined) {
          void p.shell.setDeviceToken({ token: a.deviceToken ?? "", lang: a.lang ?? undefined }).catch(() => {});
        }
        // Android's next cold starts: what to do ahead, and the host to connect to early. The
        // database host answers over HTTP/3 (Cloudflare); the site's own host does not yet.
        if (platform === "android" && androidBuild() >= 2 && a.start) {
          let db: string[] = [];
          try {
            db = [new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").origin].filter((o) => o.startsWith("https://"));
          } catch {}
          try {
            void p.shell.tune?.({ start: a.start, warm: db, quic: db })?.catch(() => {});
          } catch {}
        }
        setGate(a.required && a.url ? { url: a.url, min: a.min ?? 0, version: info.version, build, platform } : null);
      } catch {
        // offline or an old bridge: never block the app because the check failed
      }
    };

    void check();
    void box.then(async (p) => {
      const h = await p?.app.addListener("appStateChange", ({ isActive }) => {
        if (isActive) void check();
      });
      if (stopped) h?.remove();
      else handle = h;
    });
    return () => {
      stopped = true;
      handle?.remove();
    };
  }, []);

  useEffect(() => {
    if (!gate) return;
    // Keep the page behind from scrolling or being reached by the keyboard.
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = "hidden";
    (document.activeElement as HTMLElement | null)?.blur?.();
    return () => {
      html.style.overflow = before;
    };
  }, [gate]);

  if (!gate) return null;
  const c = typeof document !== "undefined" && document.documentElement.lang === "en" ? copy.en : copy.fr;
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="app-update-title"
      className="fixed inset-0 z-[2147483000] flex flex-col items-center justify-center bg-paper px-6 text-center"
      style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/politique-icon-1024.png" alt="" width={88} height={88} className="mb-6 rounded-[22px] shadow-lg" />
      <h1 id="app-update-title" className="font-display text-[26px] font-bold leading-tight">{c.title}</h1>
      <p className="mt-3 max-w-[340px] text-[15px] text-muted">{c.body}</p>
      <p className="mt-2 max-w-[340px] text-[14px] text-muted">{gate.platform === "ios" ? (/testflight/i.test(gate.url) ? c.iosBeta : c.ios) : c.android}</p>
      {/* data-native-link: the phone itself opens TestFlight or the store, not the in-app browser sheet. */}
      <a
        href={gate.url}
        data-native-link
        className="btn-primary mt-8 w-full max-w-[320px] justify-center text-[16px]"
        onClick={(e) => {
          if (gate.platform !== "android" || androidBuild() < 2) return;
          // Google Play downloads and installs the update without leaving the app. Where it has
          // none to offer (an app not installed from Play), the store page opens as before.
          e.preventDefault();
          const page = () => {
            window.location.href = gate.url;
          };
          void androidShell()
            .then((a) => (a ? a.shell.update() : { started: false }))
            .then((r) => {
              if (!r.started) page();
            })
            .catch(page);
        }}
      >
        {c.button}
      </a>
      <p className="mt-6 text-[12px] text-muted">
        {c.yours} {gate.version} ({gate.build}) · {c.needed} ({gate.min})
      </p>
    </div>
  );
}
