"use client";

import { useEffect, useRef, useState } from "react";
import { useMediaEl } from "./use-media-el";

/**
 * A call video that always fills its frame ("cover") or shows whole ("contain"), placed by us.
 *
 * Safari framed call videos with CSS object-fit from a picture size it does not always update: when
 * the other phone changes its resolution mid-call (it does so by itself on a weaker network, or on
 * a camera switch or rotation), the picture could stay a small rectangle inside its black frame.
 * Here the video element itself is given the picture's exact proportions, computed from its real
 * size, and the picture is stretched to that element ("fill"), so there is no inner box left for
 * Safari to get wrong: at worst for an instant the proportions are a little off, never a black band.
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
  const [place, setPlace] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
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
    // Safari does not always announce a new picture size: look again regularly (cheap: a few reads).
    const id = window.setInterval(measure, 500);
    return () => {
      events.forEach((e) => el.removeEventListener(e, measure));
      ro?.disconnect();
      window.clearInterval(id);
    };
  }, [ref, fit]);

  const style: React.CSSProperties = place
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
        aria-label={label}
        data-remote={remote ? "" : undefined}
        style={style}
      />
    </div>
  );
}
