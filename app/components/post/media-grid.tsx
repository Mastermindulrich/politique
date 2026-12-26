"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import type { Media } from "@/lib/types";
import { haptic } from "@/lib/haptics";
import { I } from "../ui/icons";
import { PhotoViewer } from "../ui/photo-viewer";
import { thumbHashUrl } from "@/lib/thumbhash";
import { SmartImg } from "../ui/smart-img";
import { nativeMediaAvailable, playNative } from "@/lib/native-media";

type Lang = "fr" | "en";

const L = {
  fr: {
    show: (n: number) => `${n} média${n > 1 ? "s" : ""} · touchez pour afficher`,
    sound: "Activer le son",
    mute: "Couper le son",
    photo: "Agrandir la photo",
    full: "Regarder en plein écran",
    sensitive: "Contenu sensible",
    warn: "Ces images peuvent choquer.",
    look: "Afficher",
    signIn: "Connectez-vous pour voir ces images.",
  },
  en: {
    show: (n: number) => `${n} item${n > 1 ? "s" : ""} · tap to load`,
    sound: "Turn sound on",
    mute: "Turn sound off",
    photo: "Open photo",
    full: "Watch full screen",
    sensitive: "Sensitive content",
    warn: "These images may be upsetting.",
    look: "Show",
    signIn: "Sign in to see these images.",
  },
};

/** The cover over a sensitive photo or video: nothing of it is loaded before "Show" is touched. */
export function SensitiveCover({ lang, onShow }: { lang: Lang; onShow?: () => void }) {
  const l = L[lang];
  return (
    <div className="mt-3 flex min-h-[150px] flex-col items-center justify-center gap-1 rounded-2xl border border-line bg-paper px-4 py-5 text-center">
      <I.eyeOff className="h-6 w-6 text-muted" />
      <p className="text-[15px] font-bold">{l.sensitive}</p>
      <p className="text-[13px] text-muted">{onShow ? l.warn : l.signIn}</p>
      {onShow && <button type="button" className="btn-ghost btn-sm mt-2" onClick={(e) => { e.stopPropagation(); haptic("light"); onShow(); }}>{l.look}</button>}
    </div>
  );
}

export function MediaGrid({ media, lowData = false, compact = false, lang = "fr", sensitive = false }: { sensitive?: boolean; media: Media[]; lowData?: boolean; compact?: boolean; lang?: Lang }) {
  const l = L[lang];
  const [open, setOpen] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(!lowData);
  const [shown, setShown] = useState(false);
  if (!media.length) return null;
  if (sensitive && !shown) return <SensitiveCover lang={lang} onShow={() => { setShown(true); setLoaded(true); }} />;

  if (!loaded) {
    return (
      <button type="button" onClick={(e) => { e.stopPropagation(); setLoaded(true); }} className="mt-3 flex h-24 w-full items-center justify-center rounded-2xl border border-dashed border-line bg-paper text-[14px] font-semibold text-muted">
        {l.show(media.length)}
      </button>
    );
  }

  // The viewer shows the photos, so a tap on the third photo must open the third photo and not the
  // third item, which could be a video.
  const shots = media.filter((m) => m.type === "image");
  const shotIndex = (i: number) => media.slice(0, i).filter((m) => m.type === "image").length;

  const n = media.length;
  const cls = n === 1 ? "grid-cols-1" : "grid-cols-2";
  return (
    <>
      <div className={`mt-3 grid gap-0.5 overflow-hidden rounded-2xl border border-line ${cls}`} onClick={(e) => e.stopPropagation()}>
        {media.map((m, i) => (
          <div
            key={i}
            className={`relative bg-paper ${n === 3 && i === 0 ? "row-span-2" : ""} ${compact ? "max-h-56" : ""}`}
            // A lone photo keeps its own shape (no taller than 4:3 portrait), so its space is held
            // before it loads and the feed never jumps. Photos posted before sizes were recorded
            // simply size themselves as before.
            style={n === 1 && m.type === "image" && m.width && m.height ? { aspectRatio: Math.max(m.width / m.height, 0.75), maxHeight: compact ? 224 : 520 } : undefined}
          >
            {m.type === "video" ? (
              <Clip media={m} lang={lang} />
            ) : (
              <button type="button" aria-label={l.photo} onClick={() => setOpen(shotIndex(i))} className="block h-full w-full active:scale-100">
                <Photo media={m} className={`h-full w-full object-cover ${n === 1 ? "max-h-[520px]" : "aspect-square"}`} />
              </button>
            )}
          </div>
        ))}
      </div>
      {open !== null && shots.length > 0 && (
        <PhotoViewer images={shots.map((m) => ({ url: m.url, alt: m.alt }))} index={open} lang={lang} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

/**
 * A photo that shows its blurred ThumbHash preview at once and fades in when it has loaded, like
 * the photos in the big native apps. Photos posted before previews existed simply load as before.
 */
function Photo({ media, className }: { media: Media; className: string }) {
  const preview = thumbHashUrl(media.thumbhash);
  const img = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(!preview);
  // A photo already in the cache can finish before React listens for "load".
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth > 0) setReady(true);
  }, []);
  const photo = (
    <SmartImg
      ref={img}
      src={media.url}
      alt={media.alt ?? ""}
      loading="lazy"
      decoding="async"
      width={media.width}
      height={media.height}
      onLoad={() => setReady(true)}
      onError={() => setReady(true)}
      className={`${className} ${preview ? `transition-opacity duration-300 ${ready ? "opacity-100" : "opacity-0"}` : ""}`}
    />
  );
  if (!preview) return photo;
  // The preview sits behind the photo (on the photo itself it would fade out with it).
  return (
    <span className="block h-full w-full bg-cover bg-center" style={{ backgroundImage: `url(${preview})` }}>
      {photo}
    </span>
  );
}

/**
 * A video in the feed behaves like one in a native app: it starts by itself while it is on screen,
 * silently and on a loop, and it stops as soon as it scrolls away so the phone stops working on it.
 * The browser's own control bar is left out; the only control is the sound.
 * In the apps a tap opens the phone's own player, full screen, where it was (picture in picture,
 * hardware decoding, the system's controls), as on Instagram or X.
 */
function Clip({ media, lang }: { media: Media; lang: Lang }) {
  const l = L[lang];
  const video = useRef<HTMLVideoElement>(null);
  const [sound, setSound] = useState(false);
  const [native, setNative] = useState(false);
  useEffect(() => {
    void nativeMediaAvailable().then(setNative);
  }, []);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void el.play().catch(() => {});
        else el.pause();
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <>
      <video
        ref={video}
        src={media.url}
        poster={media.poster}
        muted={!sound}
        playsInline
        loop
        preload="metadata"
        aria-label={native ? l.full : undefined}
        onClick={
          native
            ? (e) => {
                e.stopPropagation();
                e.preventDefault();
                const el = video.current;
                haptic("light");
                void playNative(media.url, el?.currentTime ?? 0).then((ok) => {
                  if (ok) el?.pause();
                });
              }
            : undefined
        }
        className="h-full max-h-[520px] w-full bg-black object-contain"
      />
      <button
        type="button"
        aria-label={sound ? l.mute : l.sound}
        aria-pressed={sound}
        onClick={(e) => {
          e.stopPropagation();
          haptic("light");
          setSound((s) => !s);
          // Turning the sound on is also a press on "play" as far as the browser is concerned.
          void video.current?.play().catch(() => {});
        }}
        className="icon-btn absolute bottom-2 right-2 h-11 w-11 bg-black/55 text-white hover:bg-black/70 hover:text-white active:bg-black/80"
      >
        {sound ? (
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 5 6.5 9H3v6h3.5L11 19z" />
            <path d="M15 9.5a3.5 3.5 0 0 1 0 5M17.5 7a7 7 0 0 1 0 10" />
          </svg>
        ) : (
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M11 5 6.5 9H3v6h3.5L11 19z" />
            <path d="m16 10 4 4M20 10l-4 4" />
          </svg>
        )}
      </button>
    </>
  );
}
