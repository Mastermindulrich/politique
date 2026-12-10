"use client";
// Crop and zoom a profile photo or banner before it goes up, with Cropper.js
// (Chen Fengyuan, MIT, https://github.com/fengyuanchen/cropperjs). The frame stays still; the
// photo moves under the finger and zooms with a pinch (or the mouse wheel on a computer).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { haptic } from "@/lib/haptics";
import { useBack } from "@/lib/back";

type Kind = "avatar" | "banner";
const SHAPE: Record<Kind, { ratio: number; width: number; height: number }> = {
  avatar: { ratio: 1, width: 800, height: 800 },
  banner: { ratio: 3, width: 1500, height: 500 },
};
const L = {
  fr: { title: { avatar: "Recadrer la photo", banner: "Recadrer la bannière" }, cancel: "Annuler", done: "Valider", hint: "Déplacez et pincez pour cadrer", zoomIn: "Agrandir", zoomOut: "Réduire" },
  en: { title: { avatar: "Crop photo", banner: "Crop banner" }, cancel: "Cancel", done: "Done", hint: "Drag and pinch to frame", zoomIn: "Zoom in", zoomOut: "Zoom out" },
};

type Selection = HTMLElement & { $toCanvas: (o?: { width?: number; height?: number }) => Promise<HTMLCanvasElement> };
type Selection2 = Selection & { x: number; y: number; width: number; height: number; $change: (x: number, y: number, w: number, h: number) => unknown };
type Img = HTMLElement & { $zoom: (scale: number) => unknown; $move: (x: number, y?: number) => unknown; $ready: () => Promise<unknown> };
type Instance = { destroy: () => void; getCropperSelection: () => Selection2 | null; getCropperImage: () => Img | null; getCropperCanvas: () => HTMLElement | null };

/** Zoom factor for `$zoom`, which reads negative numbers as 1 / (1 - n). */
const zoomBy = (k: number) => (k >= 1 ? k - 1 : 1 - 1 / k);

/**
 * Start with the photo just covering the frame, centred on it, and never let a drag or a pinch
 * pull an edge of the photo inside the frame (no empty band in the result).
 */
async function keepFrameCovered(inst: Instance) {
  const image = inst.getCropperImage();
  const sel = inst.getCropperSelection();
  const canvas = inst.getCropperCanvas();
  if (!image || !sel || !canvas) return;
  await image.$ready();
  await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  const c = canvas.getBoundingClientRect();
  // The frame: 86 % of the narrow side for a photo, 94 % of the width for a banner, centred.
  const ratio = Number(sel.getAttribute("aspect-ratio")) || 1;
  let w = ratio === 1 ? 0.86 * Math.min(c.width, c.height) : 0.94 * c.width;
  let h = w / ratio;
  if (h > 0.86 * c.height) { h = 0.86 * c.height; w = h * ratio; }
  sel.$change((c.width - w) / 2, (c.height - h) / 2, w, h);
  let r = image.getBoundingClientRect();
  if (!r.width || !r.height || !sel.width) return;
  const k = Math.max(sel.width / r.width, sel.height / r.height);
  if (Math.abs(k - 1) > 0.001) image.$zoom(zoomBy(k));
  r = image.getBoundingClientRect();
  image.$move(c.x + sel.x + sel.width / 2 - (r.x + r.width / 2), c.y + sel.y + sel.height / 2 - (r.y + r.height / 2));
  image.addEventListener("change", (e) => {
    const { x, y, width, height } = (e as CustomEvent<{ x: number; y: number; width: number; height: number }>).detail;
    const t = 0.5;
    if (x > sel.x + t || y > sel.y + t || x + width < sel.x + sel.width - t || y + height < sel.y + sel.height - t) e.preventDefault();
  });
}

/**
 * Full-screen cropper. `onDone` gets a JPEG of the framed part (cropping re-encodes the photo, which
 * also drops its hidden metadata such as the GPS position), or the original file if the browser
 * cannot crop.
 */
export function ImageCropper({ file, kind, lang, onDone, onCancel }: { file: File; kind: Kind; lang: "fr" | "en"; onDone: (out: File) => void; onCancel: () => void }) {
  // Android's back gesture cancels the crop and stays on the screen underneath (lib/back.ts).
  useBack(true, () => {
    onCancel();
    return true;
  });
  const l = L[lang];
  const box = useRef<HTMLDivElement>(null);
  const inst = useRef<Instance | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const url = URL.createObjectURL(file);
    (async () => {
      try {
        const { default: Cropper } = await import("cropperjs");
        if (!alive || !box.current) return;
        const img = new Image();
        img.src = url;
        img.alt = "";
        await img.decode().catch(() => undefined);
        if (!alive || !box.current) return;
        box.current.appendChild(img);
        const shape = SHAPE[kind];
        inst.current = new Cropper(img, {
          container: box.current,
          template:
            '<cropper-canvas style="height:100%;width:100%">' +
            '<cropper-image initial-center-size="cover" scalable translatable></cropper-image>' +
            '<cropper-shade theme-color="rgba(0,0,0,0.6)"></cropper-shade>' +
            '<cropper-handle action="move" plain></cropper-handle>' +
            `<cropper-selection initial-coverage="0.86" aspect-ratio="${shape.ratio}" outlined${kind === "avatar" ? ' class="round"' : ""}></cropper-selection>` +
            "</cropper-canvas>",
        }) as unknown as Instance;
        await keepFrameCovered(inst.current).catch(() => undefined);
        if (alive) setReady(true);
      } catch {
        if (alive) onDone(file);
      }
    })();
    return () => {
      alive = false;
      inst.current?.destroy();
      inst.current = null;
      URL.revokeObjectURL(url);
    };
    // The file and kind do not change while the cropper is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = async () => {
    const sel = inst.current?.getCropperSelection();
    if (!sel) return onDone(file);
    setBusy(true);
    try {
      const shape = SHAPE[kind];
      const canvas = await sel.$toCanvas({ width: shape.width, height: shape.height });
      // Behind the photo, should the frame reach past it: the app's paper colour, never black.
      const flat = document.createElement("canvas");
      flat.width = canvas.width;
      flat.height = canvas.height;
      const ctx = flat.getContext("2d");
      if (!ctx) return onDone(file);
      ctx.fillStyle = "#f4f1ea";
      ctx.fillRect(0, 0, flat.width, flat.height);
      ctx.drawImage(canvas, 0, 0);
      const blob = await new Promise<Blob | null>((ok) => flat.toBlob(ok, "image/jpeg", 0.92));
      haptic("success");
      onDone(blob ? new File([blob], `${kind}.jpg`, { type: "image/jpeg" }) : file);
    } catch {
      onDone(file);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={l.title[kind]} className="fixed inset-0 z-[90] flex flex-col bg-black text-white">
      <div className="flex items-center justify-between px-3 pb-2 pt-[max(12px,env(safe-area-inset-top))]">
        <button type="button" onClick={onCancel} className="min-h-[44px] px-3 text-[16px]">{l.cancel}</button>
        <span className="text-[16px] font-bold">{l.title[kind]}</span>
        <button type="button" onClick={finish} disabled={!ready || busy} className="min-h-[44px] rounded-full bg-white px-4 text-[15px] font-bold text-black disabled:opacity-50">{l.done}</button>
      </div>
      <div ref={box} className="image-cropper relative min-h-0 flex-1 touch-none" />
      <div className="flex items-center justify-center gap-4 px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3 text-[13px] text-white/70">
        <button type="button" aria-label={l.zoomOut} onClick={() => inst.current?.getCropperImage()?.$zoom(-0.1)} className="h-11 w-11 rounded-full bg-white/15 text-[22px] leading-none">−</button>
        <span>{l.hint}</span>
        <button type="button" aria-label={l.zoomIn} onClick={() => inst.current?.getCropperImage()?.$zoom(0.1)} className="h-11 w-11 rounded-full bg-white/15 text-[22px] leading-none">+</button>
      </div>
    </div>,
    document.body,
  );
}
