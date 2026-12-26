import { Suspense } from "react";
import { APP_STORE_URL, PLAY_STORE_URL, onGooglePlay } from "@/lib/app-stores";
import type { Lang } from "@/lib/content";
import { GetAppBar } from "./get-app-bar";

/**
 * "Get the app" on the website. Which phone is reading is known before the first paint
 * (lib/boot-prefs.ts marks <html> with os-ios, android and get-app), so the pages stay the same for
 * everyone, cached at the edge, and nothing jumps when they open.
 */

/** The slim card at the top of a page, on phones, in the browser only. Android's appears once the app is on Google Play. */
export function GetAppCard({ lang }: { lang: Lang }) {
  return (
    <>
      <GetAppBar os="ios" href={APP_STORE_URL} lang={lang} />
      <Suspense fallback={null}>
        <AndroidCard lang={lang} />
      </Suspense>
    </>
  );
}

async function AndroidCard({ lang }: { lang: Lang }) {
  return (await onGooglePlay()) ? <GetAppBar os="android" href={PLAY_STORE_URL} lang={lang} /> : null;
}

const copy = {
  fr: {
    title: "POLITIQUE, dans votre poche",
    body: "Recevez la réponse de vos élus dès qu'elle tombe, appelez, écrivez et gardez les services de votre commune à portée de main. L'application est gratuite.",
    soon: "Bientôt sur Google Play",
    soonPhone: "L'application Android arrive bientôt sur Google Play. En attendant, tout fonctionne déjà ici, dans votre navigateur.",
    scan: "Scannez avec votre téléphone",
    qr: "Code QR : ouvre la page de téléchargement de POLITIQUE sur votre téléphone",
    ios: "Télécharger POLITIQUE dans l'App Store",
    android: "Télécharger POLITIQUE sur Google Play",
  },
  en: {
    title: "POLITIQUE, in your pocket",
    body: "Hear from your officials the moment they answer, call, message and keep your commune's services close at hand. The app is free.",
    soon: "Coming soon to Google Play",
    soonPhone: "The Android app is coming soon to Google Play. Until then, everything already works here, in your browser.",
    scan: "Scan with your phone",
    qr: "QR code: opens POLITIQUE's download page on your phone",
    ios: "Download POLITIQUE on the App Store",
    android: "Get POLITIQUE on Google Play",
  },
};

/** The landing page's card: the reader's own store on a phone, both stores and a QR code on a computer. */
export async function GetAppSection({ lang }: { lang: Lang }) {
  const t = copy[lang];
  const play = await onGooglePlay();
  return (
    <section id="application" className="container-x scroll-mt-16 pb-14 md:pb-24">
      <div className="relative isolate flex items-center justify-between gap-10 overflow-hidden rounded-[32px] border border-line bg-paper p-6 sm:p-10 lg:px-14">
        <div aria-hidden="true" className="absolute -left-20 -top-24 -z-10 h-64 w-64 rounded-full bg-[#0A7A4A]/[0.12] blur-3xl" />
        <div aria-hidden="true" className="absolute -bottom-24 right-0 -z-10 h-64 w-64 rounded-full bg-[#F07C00]/[0.12] blur-3xl" />
        <div className="min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/icon-192.png" alt="" width={64} height={64} className="h-16 w-16 rounded-[15px] shadow-[0_10px_24px_-12px_rgba(22,24,28,0.55)]" />
          <h2 className="mt-5 font-display text-[28px] font-bold leading-[1.1] tracking-tight sm:text-[38px]">{t.title}</h2>
          <p className="mt-3 max-w-xl text-[16px] leading-relaxed text-muted sm:text-[17px]">{t.body}</p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <a href={APP_STORE_URL} aria-label={t.ios} className="tap rounded-[9px] [html.android_&]:hidden">
              <Badge src={`/get-app/app-store-${lang}.svg`} ratio={lang === "fr" ? 127 / 40 : 3} />
            </a>
            {play ? (
              <a href={PLAY_STORE_URL} aria-label={t.android} className="tap rounded-[9px] [html.os-ios_&]:hidden">
                <Badge src={`/get-app/google-play-${lang}.svg`} ratio={241 / 71} />
              </a>
            ) : (
              <>
                <span className="inline-flex h-[52px] items-center rounded-[10px] border border-line bg-white px-4 text-[14px] font-semibold text-muted [html.android_&]:hidden [html.os-ios_&]:hidden">{t.soon}</span>
                <p className="hidden max-w-md text-[15px] font-semibold leading-relaxed text-ink [html.android_&]:block">{t.soonPhone}</p>
              </>
            )}
          </div>
        </div>
        <figure className="hidden flex-none flex-col items-center gap-3 md:flex [html.android_&]:hidden [html.os-ios_&]:hidden">
          <span className="rounded-3xl border border-line bg-white p-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/get-app/qr.svg" alt={t.qr} width={148} height={148} loading="lazy" className="h-[148px] w-[148px]" />
          </span>
          <figcaption className="text-[14px] font-medium text-muted">{t.scan}</figcaption>
        </figure>
      </div>
    </section>
  );
}

/** Apple's and Google's own artwork, unchanged as their rules ask, both 52 px high. */
function Badge({ src, ratio }: { src: string; ratio: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={Math.round(52 * ratio)} height={52} loading="lazy" className="h-[52px] w-auto" />;
}
