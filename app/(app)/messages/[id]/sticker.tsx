"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { stickerFile } from "@/lib/stickers";

type Lottie = typeof import("lottie-web/build/player/lottie_light").default;
let lottie: Promise<Lottie> | null = null;
const files = new Map<string, Promise<unknown>>();
const loadLottie = () => (lottie ??= import("lottie-web/build/player/lottie_light").then((m) => m.default));
const loadFile = (src: string) => {
  if (!files.has(src)) files.set(src, fetch(src).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).catch((e) => { files.delete(src); throw e; }));
  return files.get(src)!;
};

/**
 * One sticker, without a bubble. Animated ones play only while on screen (and not at all for
 * people who asked their phone for less motion); until the animation is ready the system's
 * own emoji stands in, so nothing jumps.
 */
export function StickerView({ id, size = 136, label }: { id: string; size?: number; label?: string }) {
  const f = stickerFile(id);
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!f || f.kind !== "lottie" || !box.current) return;
    const el = box.current;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let anim: ReturnType<Lottie["loadAnimation"]> | null = null;
    let visible = false;
    let gone = false;
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (anim) {
        if (visible && !still) anim.play();
        else anim.pause();
        return;
      }
      if (!visible) return;
      void Promise.all([loadLottie(), loadFile(f.src)]).then(([L, data]) => {
        if (gone || anim) return;
        anim = L.loadAnimation({ container: el, renderer: "svg", loop: true, autoplay: false, animationData: data, rendererSettings: { preserveAspectRatio: "xMidYMid meet" } });
        anim.addEventListener("DOMLoaded", () => setReady(true));
        if (still) anim.goToAndStop(0, true);
        else if (visible) anim.play();
      }).catch(() => null);
    }, { rootMargin: "120px" });
    io.observe(el);
    return () => {
      gone = true;
      io.disconnect();
      anim?.destroy();
    };
  }, [f?.kind, f?.src]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!f) return <span className="text-[13px] italic text-muted">Sticker</span>;
  if (f.kind === "image") {
    return <img src={f.src} alt={label ?? f.label} width={size} height={size} loading="lazy" draggable={false} className="select-none" style={{ width: size, height: size }} />;
  }
  return (
    <div role="img" aria-label={label ?? f.label} className="relative select-none" style={{ width: size, height: size }}>
      {!ready && <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center leading-none" style={{ fontSize: size * 0.72 }}>{f.emoji}</span>}
      <div ref={box} aria-hidden="true" className="absolute inset-0 [&_svg]:!h-full [&_svg]:!w-full" />
    </div>
  );
}
