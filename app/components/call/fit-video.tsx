"use client";

import { useEffect, useRef, useState } from "react";
import { useMediaEl } from "./use-media-el";

/** Safari and the iPhone app (every browser on iPhone is WebKit). */
export function isWebKit() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) return true;
  return /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Android|Edg\//.test(ua);
}

/**
 * Paints a live <video> onto a <canvas> that fills `frame`, frame by frame, when `on` is true.
 * Used on WebKit, whose own video layer can stretch a portrait camera picture into a 4:3 band
 * (see FitVideo). `posY` places a "cover" picture vertically (0 = top, 0.5 = centre).
 */
export function usePaintedVideo(
  on: boolean,
  videoRef: React.RefObject<HTMLVideoElement | null>,
  frameRef: React.RefObject<HTMLElement | null>,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  { fit, mirrored, posY = 0.5, onFail }: { fit: "cover" | "contain"; mirrored: boolean; posY?: number; onFail?: () => void },
) {
  const failRef = useRef(onFail);
  failRef.current = onFail;
  useEffect(() => {
    if (!on) return;
    const el = videoRef.current;
    const frame = frameRef.current;
    const cv = canvasRef.current;
    if (!el || !frame || !cv) return;
    const ctx = cv.getContext("2d", { alpha: false });
    if (!ctx) {
      failRef.current?.();
      return;
    }
    let stop = false;
    let raf = 0;
    let vfc = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const draw = () => {
      const fw = frame.clientWidth;
      const fh = frame.clientHeight;
      const vw = el.videoWidth;
      const vh = el.videoHeight;
      if (!fw || !fh || !vw || !vh || el.readyState < 2) return;
      const cw = Math.round(fw * dpr);
      const ch = Math.round(fh * dpr);
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw;
        cv.height = ch;
      }
      const k = fit === "cover" ? Math.max(cw / vw, ch / vh) : Math.min(cw / vw, ch / vh);
      const dw = vw * k;
      const dh = vh * k;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, cw, ch);
      if (mirrored) ctx.setTransform(-1, 0, 0, 1, cw, 0);
      try {
        ctx.drawImage(el, (cw - dw) / 2, (ch - dh) * posY, dw, dh);
      } catch {
        stop = true;
        failRef.current?.();
      }
    };
    const loop = () => {
      if (stop) return;
      draw();
      if (typeof el.requestVideoFrameCallback === "function") vfc = el.requestVideoFrameCallback(loop);
      else raf = requestAnimationFrame(loop);
    };
    loop();
    // New frames can stop coming (camera off): still redraw when the frame changes size.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(draw) : null;
    ro?.observe(frame);
    // requestVideoFrameCallback stops when the player is re-attached: restart it now and then.
    const id = window.setInterval(() => {
      if (stop || typeof el.requestVideoFrameCallback !== "function") return;
      if (vfc) el.cancelVideoFrameCallback(vfc);
      vfc = el.requestVideoFrameCallback(loop);
    }, 1000);
    return () => {
      stop = true;
      cancelAnimationFrame(raf);
      if (vfc && typeof el.cancelVideoFrameCallback === "function") el.cancelVideoFrameCallback(vfc);
      ro?.disconnect();
      window.clearInterval(id);
    };
  }, [on, videoRef, frameRef, canvasRef, fit, mirrored, posY]);
}

/** Style that keeps a painted <video> decoding while invisible (the canvas shows the picture). */
export const PAINT_SOURCE_STYLE: React.CSSProperties = { position: "absolute", left: 0, top: 0, width: 2, height: 2, opacity: 0.01, pointerEvents: "none" };

/**
 * A call video that always fills its frame ("cover") or shows whole ("contain").
 *
 * On iPhone, WebKit draws a <video> through its own picture layer, and that layer sizes the
 * picture from the camera's unrotated proportions (landscape 4:3) while the frames themselves are
 * portrait: the face came out stretched wide in a band with black above and below, or as a small
 * rectangle, whatever CSS said. So on WebKit the picture is painted by us onto a <canvas>, frame by
 * frame, at the proportions the video reports (videoWidth/videoHeight, which are right). The
 * <video> only decodes, kept tiny and nearly transparent (the same trick as the effects engine).
 * Elsewhere, and on WebKit if painting ever fails, the <video> is shown, sized by us ("fill").
 */
export function FitVideo({ stream, tick, fit = "cover", mirrored = false, className = "", label, remote }: {
  stream: MediaStream | null;
  tick: unknown;
  fit?: "cover" | "contain";
  mirrored?: boolean;
  className?: string;
  label?: string;
  remote?: boolean;
}) {
  const ref = useMediaEl<HTMLVideoElement>(stream, tick);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [paint, setPaint] = useState(false);
  const [place, setPlace] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => setPaint(isWebKit()), []);

  usePaintedVideo(paint, ref, box, canvas, { fit, mirrored, onFail: () => setPaint(false) });

  // Plain mode: give the <video> the picture's exact proportions.
  useEffect(() => {
    if (paint) return;
    const el = ref.current;
    const frame = box.current;
    if (!el || !frame) return;
    let last = "";
    const measure = () => {
      const fw = frame.clientWidth;
      const fh = frame.clientHeight;
      const vw = el.videoWidth;
      const vh = el.videoHeight;
      const key = `${fw}x${fh}:${vw}x${vh}:${fit}`;
      if (key === last) return;
      last = key;
      if (!fw || !fh || !vw || !vh) {
        setPlace(null);
        return;
      }
      const k = fit === "cover" ? Math.max(fw / vw, fh / vh) : Math.min(fw / vw, fh / vh);
      setPlace({ w: Math.round(vw * k) + 1, h: Math.round(vh * k) + 1 });
    };
    measure();
    const events = ["loadedmetadata", "resize", "playing", "loadeddata"];
    events.forEach((e) => el.addEventListener(e, measure));
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(frame);
    const id = window.setInterval(measure, 500);
    return () => {
      events.forEach((e) => el.removeEventListener(e, measure));
      ro?.disconnect();
      window.clearInterval(id);
    };
  }, [paint, ref, fit]);

  const style: React.CSSProperties = paint
    ? PAINT_SOURCE_STYLE
    : place
      ? { position: "absolute", left: "50%", top: "50%", width: place.w, height: place.h, maxWidth: "none", objectFit: "fill", transform: `translate(-50%, -50%)${mirrored ? " scaleX(-1)" : ""}` }
      : { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: fit, transform: mirrored ? "scaleX(-1)" : undefined };

  return (
    <div ref={box} className={`${/\b(absolute|fixed)\b/.test(className) ? "" : "relative"} overflow-hidden ${className}`}>
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        disablePictureInPicture
        disableRemotePlayback
        x-webkit-airplay="deny"
        aria-label={paint ? undefined : label}
        aria-hidden={paint || undefined}
        data-remote={remote ? "" : undefined}
        style={style}
      />
      {paint && (
        <canvas
          ref={canvas}
          role="img"
          aria-label={label}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" }}
        />
      )}
    </div>
  );
}
